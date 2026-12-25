import { test } from "node:test";
import assert from "node:assert/strict";

import {
  auditDriveClient,
  auditOutcomeFor,
  CONNECT_CALLBACK_PATH,
  createDriveClient,
  DriveAccessDeniedError,
  type DriveAuditSink,
  DriveAuthError,
  driveError,
  DriveNotFoundError,
  DriveSetupError,
  DriveTransientError,
  DriveUnreadableError,
  emailFromIdToken,
  exchangeCode,
  grantTokenSource,
  isConnectRedirectUri,
  parseScopes,
  refreshAccessToken,
  resourceKeyHeader,
  revokeToken,
  TOKEN_URL,
} from "../supabase/functions/_shared/drive.ts";
import { TransientFetchError } from "../supabase/functions/_shared/safe-fetch.ts";
import { DRIVE_CALLBACK_PATH } from "../src/lib/google-drive-connect.ts";

const ID = "1W6ecDCIjI_1K5xw2xsi1cPr20NvhGiin";
const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n");
const CREDS = { clientId: "client-id", clientSecret: "client-secret" };

test("redirect URIs: Polya's callback path on https, or localhost http", () => {
  assert.equal(DRIVE_CALLBACK_PATH, CONNECT_CALLBACK_PATH, "web route and edge check agree");
  assert.ok(isConnectRedirectUri("https://askpolya.com/auth/google-drive/callback"));
  assert.ok(isConnectRedirectUri("http://localhost:3000/auth/google-drive/callback"));
  assert.ok(isConnectRedirectUri("http://127.0.0.1:3000/auth/google-drive/callback"));
  for (const bad of [
    "http://askpolya.com/auth/google-drive/callback",
    "https://askpolya.com/auth/callback",
    "https://askpolya.com/auth/google-drive/callback?x=1",
    "https://user@askpolya.com/auth/google-drive/callback",
    "https://intranet/auth/google-drive/callback",
    "chrome-extension://abc/auth/google-drive/callback",
    42,
  ]) {
    assert.equal(isConnectRedirectUri(bad), false, String(bad));
  }
});

// --- errors -----------------------------------------------------------------

const reasons = (...list: string[]) => ({ error: { errors: list.map((reason) => ({ reason })) } });

test("driveError separates not found, no access, setup, and retryable failures", () => {
  assert.ok(driveError(401, null) instanceof DriveAuthError);
  assert.ok(driveError(404, reasons("notFound")) instanceof DriveNotFoundError);
  assert.ok(driveError(403, reasons("insufficientScopes")) instanceof DriveAuthError);
  assert.ok(driveError(403, reasons("appNotAuthorizedToFile")) instanceof DriveNotFoundError);
  assert.equal((driveError(403, reasons("insufficientFilePermissions")) as DriveAccessDeniedError).reason, "not_shared");
  assert.equal((driveError(403, reasons("domainPolicy")) as DriveAccessDeniedError).reason, "admin_policy");
  assert.equal((driveError(403, reasons("cannotDownloadFile")) as DriveUnreadableError).reason, "no_download");
  assert.equal((driveError(403, reasons("exportSizeLimitExceeded")) as DriveUnreadableError).reason, "too_large");
  assert.equal((driveError(403, reasons("accessNotConfigured")) as DriveSetupError).reason, "api_disabled");
  assert.equal(
    (driveError(403, { error: { details: [{ reason: "SERVICE_DISABLED" }] } }) as DriveSetupError).reason,
    "api_disabled",
  );
  const limited = driveError(403, reasons("userRateLimitExceeded"));
  assert.ok(limited instanceof TransientFetchError, "the pump retries it");
  assert.equal((driveError(503, null) as DriveTransientError).status, 503);
  assert.ok(driveError(429, null) instanceof DriveTransientError);
  assert.ok(driveError(403, "<html>") instanceof DriveAccessDeniedError, "unparseable 403 = no access");
  assert.ok(!driveError(400, null).message.includes("<"), "never echoes the body");
});

test("auditOutcomeFor maps errors onto google_drive_audit outcomes", () => {
  assert.deepEqual(auditOutcomeFor(new DriveNotFoundError()), { outcome: "not_found", driveStatus: 404 });
  assert.deepEqual(auditOutcomeFor(new DriveAuthError()), { outcome: "drive_auth", driveStatus: 401 });
  assert.deepEqual(auditOutcomeFor(new DriveUnreadableError("too_large")), { outcome: "too_large", driveStatus: null });
  assert.deepEqual(auditOutcomeFor(new DriveUnreadableError("no_download")), { outcome: "drive_http", driveStatus: 403 });
  assert.deepEqual(auditOutcomeFor(new DriveAccessDeniedError()), { outcome: "drive_http", driveStatus: 403 });
  assert.deepEqual(auditOutcomeFor(new DriveTransientError("x")), { outcome: "drive_unreachable", driveStatus: null });
  assert.deepEqual(auditOutcomeFor(new DriveTransientError("x", 503)), { outcome: "drive_http", driveStatus: 503 });
  assert.deepEqual(auditOutcomeFor(new Error("boom")), { outcome: "error", driveStatus: null });
});

// --- token endpoint -----------------------------------------------------------

function idToken(payload: Record<string, unknown>): string {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${b64({ alg: "RS256" })}.${b64(payload)}.sig`;
}

test("scopes and the ID token's email parse defensively", () => {
  assert.deepEqual(parseScopes("openid  https://www.googleapis.com/auth/drive.readonly"), [
    "openid",
    "https://www.googleapis.com/auth/drive.readonly",
  ]);
  assert.deepEqual(parseScopes(undefined), []);
  assert.equal(emailFromIdToken(idToken({ email: "oski@berkeley.edu" })), "oski@berkeley.edu");
  assert.equal(emailFromIdToken("not.a.jwt.at.all"), null);
  assert.equal(emailFromIdToken(idToken({})), null);
});

function tokenEndpoint(answer: () => Response) {
  const bodies: URLSearchParams[] = [];
  const fn = async (input: string, init?: RequestInit) => {
    assert.equal(input, TOKEN_URL);
    bodies.push(new URLSearchParams(String(init?.body)));
    return answer();
  };
  return { fn, bodies };
}

test("exchangeCode sends the PKCE verifier and returns the grant", async () => {
  const api = tokenEndpoint(() =>
    Response.json({
      access_token: "at",
      expires_in: 3599,
      refresh_token: "rt",
      scope: "openid email https://www.googleapis.com/auth/drive.readonly",
      id_token: idToken({ email: "oski@berkeley.edu" }),
    }));
  const grant = await exchangeCode(api.fn, CREDS, {
    code: "4/0Abc",
    codeVerifier: "v".repeat(43),
    redirectUri: "https://askpolya.com/auth/google-drive/callback",
  });
  assert.deepEqual(grant, {
    accessToken: "at",
    expiresIn: 3599,
    refreshToken: "rt",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/drive.readonly"],
    email: "oski@berkeley.edu",
  });
  const sent = api.bodies[0]!;
  assert.equal(sent.get("grant_type"), "authorization_code");
  assert.equal(sent.get("code_verifier"), "v".repeat(43));
  assert.equal(sent.get("redirect_uri"), "https://askpolya.com/auth/google-drive/callback");
});

test("token endpoint failures: dead grant, bad client, retryable, and never the body", async () => {
  const answer = (status: number, body: unknown) => tokenEndpoint(() => Response.json(body, { status })).fn;
  await assert.rejects(refreshAccessToken(answer(400, { error: "invalid_grant" }), CREDS, "rt"), DriveAuthError);
  await assert.rejects(
    refreshAccessToken(answer(401, { error: "invalid_client" }), CREDS, "rt"),
    (e: unknown) => e instanceof DriveSetupError && e.reason === "client",
  );
  await assert.rejects(refreshAccessToken(answer(503, {}), CREDS, "rt"), DriveTransientError);
  await assert.rejects(
    refreshAccessToken(answer(400, { error: "invalid_request", error_description: "secret-ish rt" }), CREDS, "rt"),
    (e: unknown) => e instanceof Error && !e.message.includes("secret-ish"),
  );
  const offline = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(refreshAccessToken(offline, CREDS, "rt"), DriveTransientError);
  assert.equal(await revokeToken(offline, "rt"), false);
  assert.equal(await revokeToken(async () => new Response("", { status: 200 }), "rt"), true);
});

// --- Drive reads --------------------------------------------------------------

test("resource-key headers", () => {
  assert.equal(resourceKeyHeader([["id1", "k1"], ["id2", undefined]]), "id1/k1");
  assert.equal(resourceKeyHeader([["id2", undefined]]), null);
});

type Handler = (url: URL, headers: Headers) => Response | undefined;

function drive(handler: Handler) {
  const calls: Array<{ url: string; auth: string | null; keys: string | null }> = [];
  const fn = async (input: string, init?: RequestInit) => {
    assert.equal(init?.method ?? "GET", "GET", "every Drive call is a read");
    const headers = new Headers(init?.headers);
    calls.push({ url: input, auth: headers.get("Authorization"), keys: headers.get("X-Goog-Drive-Resource-Keys") });
    return handler(new URL(input), headers) ??
      Response.json({ error: { errors: [{ reason: "notFound" }] } }, { status: 404 });
  };
  return { fn, calls };
}

const meta = (id: string, mimeType: string, extra: Record<string, unknown> = {}) =>
  Response.json({ id, name: `name-${id.slice(0, 4)}`, mimeType, modifiedTime: "2026-10-01T00:00:00Z", ...extra });

test("fetchPdf refuses a file whose declared size is over the cap without downloading it", async () => {
  const api = drive(() => meta(ID, "application/pdf", { size: "999999999" }));
  await assert.rejects(
    createDriveClient(api.fn, "tok").fetchPdf(ID, { maxBytes: 1024 }),
    (e: unknown) => e instanceof DriveUnreadableError && e.reason === "too_large",
  );
  assert.equal(api.calls.length, 1);
});

test("an oversized Slides export falls back to the Docs export link with the same token", async () => {
  const DECK = "1HugeDeckHugeDeck0000000000000";
  const exportLink = `https://docs.google.com/feeds/download/presentations/Export?id=${DECK}&exportFormat=pdf`;
  const api = drive((url) => {
    if (url.hostname === "docs.google.com") return new Response(PDF);
    if (url.pathname.endsWith("/export")) {
      return Response.json({ error: { errors: [{ reason: "exportSizeLimitExceeded" }] } }, { status: 403 });
    }
    return meta(DECK, "application/vnd.google-apps.presentation", { exportLinks: { "application/pdf": exportLink } });
  });
  const file = await createDriveClient(api.fn, "tok").fetchPdf(DECK);
  assert.deepEqual(file.bytes, PDF);
  assert.equal(api.calls.at(-1)!.url, exportLink);
  assert.equal(api.calls.at(-1)!.auth, "Bearer tok");
});

test("fetchPdf downloads PDFs and exports Slides as PDF", async () => {
  const api = drive((url) => {
    if (url.pathname.endsWith("/export") || url.searchParams.get("alt") === "media") return new Response(PDF);
    if (url.pathname.endsWith("/pdf1aaaaaaaa")) return meta("pdf1aaaaaaaa", "application/pdf");
    if (url.pathname.endsWith("/deck1aaaaaaa")) {
      return meta("deck1aaaaaaa", "application/vnd.google-apps.presentation", { name: "Lecture 12" });
    }
  });
  const client = createDriveClient(api.fn, "tok");
  const pdf = await client.fetchPdf("pdf1aaaaaaaa");
  assert.deepEqual(pdf.bytes, PDF);
  assert.equal(pdf.meta.modifiedTime, "2026-10-01T00:00:00Z");
  const deck = await client.fetchPdf("deck1aaaaaaa");
  assert.deepEqual(deck.bytes, PDF);
  assert.equal(deck.meta.name, "Lecture 12");
  assert.ok(api.calls.some((c) => c.url.includes("/deck1aaaaaaa/export?mimeType=application%2Fpdf")));
  assert.ok(api.calls.every((c) => c.auth === "Bearer tok"));
});

test("fetchPdf follows a shortcut once and maps Drive refusals", async () => {
  const files: Record<string, () => Response> = {
    short1aaaaaa: () => meta("short1aaaaaa", "application/vnd.google-apps.shortcut", { shortcutDetails: { targetId: "pdf1aaaaaaaa" } }),
    pdf1aaaaaaaa: () => meta("pdf1aaaaaaaa", "application/pdf", { name: "Real.pdf" }),
    sheet1aaaaaa: () => meta("sheet1aaaaaa", "application/vnd.google-apps.spreadsheet"),
    locked1aaaaa: () => meta("locked1aaaaa", "application/pdf"),
  };
  const api = drive((url) => {
    const id = url.pathname.split("/").pop()!;
    if (url.searchParams.get("alt") !== "media") return files[id]?.();
    if (id === "pdf1aaaaaaaa") return new Response(PDF);
    return Response.json({ error: { errors: [{ reason: "cannotDownloadFile" }] } }, { status: 403 });
  });
  const client = createDriveClient(api.fn, "tok");
  assert.equal((await client.fetchPdf("short1aaaaaa")).meta.name, "Real.pdf");
  await assert.rejects(client.fetchPdf("missing1aaaa"), DriveNotFoundError);
  await assert.rejects(
    client.fetchPdf("sheet1aaaaaa"),
    (e: unknown) => e instanceof DriveUnreadableError && e.reason === "unsupported",
  );
  await assert.rejects(
    client.fetchPdf("locked1aaaaa"),
    (e: unknown) => e instanceof DriveUnreadableError && e.reason === "no_download",
  );
});

test("resource keys travel in the header, and a 401 refreshes once", async () => {
  let refreshes = 0;
  const api = drive((url, headers) => {
    if (headers.get("Authorization") !== "Bearer fresh") return new Response("", { status: 401 });
    return url.searchParams.get("alt") === "media" ? new Response(PDF) : meta(ID, "application/pdf");
  });
  let token = "stale";
  const client = createDriveClient(api.fn, async ({ forceRefresh }) => {
    if (forceRefresh) {
      refreshes++;
      token = "fresh";
    }
    return token;
  });
  const pdf = await client.fetchPdf(ID, { resourceKey: "0-key" });
  assert.equal(pdf.meta.id, ID);
  assert.equal(refreshes, 1);
  assert.equal(api.calls[0]!.keys, `${ID}/0-key`);

  // A fixed token gets no second chance.
  await assert.rejects(createDriveClient(api.fn, "stale").fetchPdf(ID), DriveAuthError);
});

// --- grant token source + audit -------------------------------------------------

test("grantTokenSource uses the cache, refreshes once at a time, and drops a dead grant", async () => {
  const now = new Date("2026-10-15T12:00:00Z");
  let refreshCalls = 0;
  const saved: string[] = [];
  let dropped = 0;
  const fetchFn = async () => {
    refreshCalls++;
    return Response.json({ access_token: `fresh-${refreshCalls}`, expires_in: 3600 });
  };
  const deps = {
    fetch: fetchFn,
    credentials: CREDS,
    refreshToken: async () => "rt",
    save: async (_grant: unknown, expiresAt: string) => {
      saved.push(expiresAt);
    },
    drop: async () => {
      dropped++;
    },
    now: () => now,
  };

  const cached = grantTokenSource({
    ...deps,
    cached: { expiresAt: "2026-10-15T12:30:00Z", accessToken: async () => "cached" },
  });
  assert.equal(await cached({ forceRefresh: false }), "cached");
  assert.equal(refreshCalls, 0);
  // Two callers at once after a 401 share one refresh.
  const [a, b] = await Promise.all([cached({ forceRefresh: true }), cached({ forceRefresh: true })]);
  assert.equal(a, "fresh-1");
  assert.equal(b, "fresh-1");
  assert.equal(refreshCalls, 1);
  assert.deepEqual(saved, ["2026-10-15T13:00:00.000Z"]);
  assert.equal(await cached({ forceRefresh: false }), "fresh-1", "the refreshed token is reused");

  const nearlyExpired = grantTokenSource({
    ...deps,
    cached: { expiresAt: "2026-10-15T12:00:30Z", accessToken: async () => "cached" },
  });
  assert.equal(await nearlyExpired({ forceRefresh: false }), "fresh-2", "under a minute left: refresh");

  const dead = grantTokenSource({
    ...deps,
    fetch: async () => Response.json({ error: "invalid_grant" }, { status: 400 }),
  });
  await assert.rejects(dead({ forceRefresh: false }), DriveAuthError);
  assert.equal(dropped, 1);
});

function memorySink(opts: { works?: boolean } = {}) {
  const rows: Array<{ action: string; fileId: string; outcome: string; bytes: number | null }> = [];
  const sink: DriveAuditSink = {
    start: async ({ action, fileId }) => {
      if (opts.works === false) return null;
      rows.push({ action, fileId, outcome: "started", bytes: null });
      return rows.length;
    },
    finish: async (id, result) => {
      Object.assign(rows[id - 1]!, { outcome: result.outcome, bytes: result.bytes });
    },
  };
  return { sink, rows };
}

test("auditDriveClient writes a row before each read and fails closed without one", async () => {
  const api = drive((url) => {
    if (url.searchParams.get("alt") === "media") return new Response(PDF);
    return url.pathname.endsWith(ID) ? meta(ID, "application/pdf") : undefined;
  });
  const { sink, rows } = memorySink();
  const client = auditDriveClient(createDriveClient(api.fn, "tok"), sink);
  await client.fetchPdf(ID);
  await assert.rejects(client.fetchPdf("1MissingMissing000000000000"), DriveNotFoundError);
  assert.deepEqual(rows, [
    { action: "read", fileId: ID, outcome: "ok", bytes: PDF.byteLength },
    { action: "read", fileId: "1MissingMissing000000000000", outcome: "not_found", bytes: null },
  ]);

  const closed = memorySink({ works: false });
  const calls = api.calls.length;
  await assert.rejects(auditDriveClient(createDriveClient(api.fn, "tok"), closed.sink).fetchPdf(ID), TransientFetchError);
  assert.equal(api.calls.length, calls, "no audit row, no read");
  await assert.rejects(client.fetchPdf("not a drive id"), DriveNotFoundError);
});

test("every request to Google has a time limit, and running out of time is retryable", async () => {
  const signals: unknown[] = [];
  const slow = async (_url: string, init?: RequestInit): Promise<Response> => {
    signals.push(init?.signal);
    throw new DOMException("timed out", "TimeoutError");
  };
  const retryable = (error: { transient?: boolean }) => error.transient === true;
  await assert.rejects(createDriveClient(slow, "access").fetchPdf(ID), retryable);
  await assert.rejects(refreshAccessToken(slow, { clientId: "id", clientSecret: "test" }, "refresh"), retryable);
  assert.ok(signals.length >= 2 && signals.every((s) => s instanceof AbortSignal));
});
