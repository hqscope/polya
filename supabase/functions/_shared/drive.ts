// Google Drive for Polya: the token calls for the student's own read-only
// Drive grant (connect, refresh, revoke), and Drive v3 reads with it
// (metadata, file bytes and exports).
//
// Why a student grant at all: course files shared only with a school's Google
// domain ("Anyone at UC Berkeley with the link") can't be fetched publicly, and
// a service account isn't in that domain. The grant is the platform's
// google_tokens 'drive' row (shared with the Scope extension).
// docs/DRIVE-SETUP.md has the Google Cloud setup.
//
// Pure module (no Deno globals; fetch is injected) so Node's test runner
// covers it. Callers: drive-grant.ts (the import pump's reader),
// drive-connection.ts + polya-google (connect / status / disconnect).
//
// READ-ONLY BY CONSTRUCTION: the only Drive calls here are GETs: file
// metadata, file bytes (alt=media) and exports (export only converts a copy
// for download). There is no create, update, copy, move,
// permission, trash or delete call, and there must never be one. The token
// endpoints act on Polya's own grant, not on anything in the student's Drive.
import {
  FILE_TIMEOUT_MS,
  type FetchLike,
  looksLikePdf,
  readCapped,
  ResponseTooLargeError,
  TransientFetchError,
} from "./safe-fetch.ts";

export type { FetchLike } from "./safe-fetch.ts";

/** A token call is one small request; past this Google isn't answering. */
const TOKEN_TIMEOUT_MS = 20_000;

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";

export const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
/**
 * What Polya asks Google for. Same set as the extension's Drive connect, so
 * one grant serves both. drive.readonly is a restricted scope: until Google's
 * verification and CASA assessment, only the google_drive_full_read allowlist
 * can connect (see docs/DRIVE-SETUP.md).
 */
export const GRANT_SCOPES: readonly string[] = ["openid", "email", DRIVE_READONLY_SCOPE];

/** Where Google sends the student back to Polya (src/app/auth/google-drive/callback). */
export const CONNECT_CALLBACK_PATH = "/auth/google-drive/callback";

/** Largest file we'll pull (matches the platform's course-file cap). */
export const MAX_GOOGLE_FILE_BYTES = 50 * 1024 * 1024;

export const PDF_MIME = "application/pdf";
export const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
export const GOOGLE_SLIDES_MIME = "application/vnd.google-apps.presentation";
export const GOOGLE_SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

// ---------------------------------------------------------------------------
// File ids
// ---------------------------------------------------------------------------

// Drive file and folder ids are URL-safe base64-ish strings (same bound the
// platform's google_drive_audit.file_id check enforces).
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

export function isDriveId(value: unknown): value is string {
  return typeof value === "string" && DRIVE_ID_RE.test(value);
}

// ---------------------------------------------------------------------------
// Errors. Messages are for logs; none echoes Google's response body.
// ---------------------------------------------------------------------------

/** The grant can't be used (expired, revoked, or missing the Drive scope): the student reconnects. */
export class DriveAuthError extends Error {
  constructor(message = "drive 401") {
    super(message);
    this.name = "DriveAuthError";
  }
}

/**
 * Drive answered 404. Drive says "not found" both for a file that doesn't
 * exist and for one this account isn't allowed to see, so this means "wrong
 * or deleted link, or not shared with this Google account".
 */
export class DriveNotFoundError extends Error {
  constructor(message = "drive not found") {
    super(message);
    this.name = "DriveNotFoundError";
  }
}

/**
 * Drive answered 403 for this file: the account knows it exists but may not
 * read it (`not_shared`), or the student's school blocks this app from Drive
 * (`admin_policy`, Workspace `domainPolicy`).
 */
export type DriveDeniedReason = "not_shared" | "admin_policy";
export class DriveAccessDeniedError extends Error {
  readonly reason: DriveDeniedReason;
  constructor(reason: DriveDeniedReason = "not_shared") {
    super(`drive denied: ${reason}`);
    this.name = "DriveAccessDeniedError";
    this.reason = reason;
  }
}

/** The owner blocked downloads, the type can't be read, or it's over the size cap. */
export type DriveUnreadableReason = "no_download" | "unsupported" | "too_large";
export class DriveUnreadableError extends Error {
  readonly reason: DriveUnreadableReason;
  constructor(reason: DriveUnreadableReason) {
    super(`drive ${reason}`);
    this.name = "DriveUnreadableError";
    this.reason = reason;
  }
}

/**
 * Polya's Google setup is wrong, so every read fails the same way: the Drive
 * API is off in the OAuth client's Cloud project (`api_disabled`), or Google
 * rejected the client id/secret (`client`). Not the student's fault.
 */
export type DriveSetupReason = "api_disabled" | "client";
export class DriveSetupError extends Error {
  readonly reason: DriveSetupReason;
  constructor(reason: DriveSetupReason) {
    super(`drive setup: ${reason}`);
    this.name = "DriveSetupError";
    this.reason = reason;
  }
}

/** Retryable (429, 5xx, rate limit, network). A TransientFetchError, so process.ts re-queues it. */
export class DriveTransientError extends TransientFetchError {
  /** Google's HTTP status, or null when Google wasn't reached. */
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "DriveTransientError";
    this.status = status;
  }
}

const SCOPE_REASONS = new Set(["insufficientPermissions", "insufficientScopes", "ACCESS_TOKEN_SCOPE_INSUFFICIENT", "authError"]);
const RATE_REASONS = new Set([
  "userRateLimitExceeded",
  "rateLimitExceeded",
  "RATE_LIMIT_EXCEEDED",
  "sharingRateLimitExceeded",
  "dailyLimitExceeded",
  "quotaExceeded",
]);
const NO_DOWNLOAD_REASONS = new Set(["cannotDownloadFile", "cannotExportFile", "fileNotDownloadable", "cannotDownloadAbusiveFile"]);
const SETUP_REASONS = new Set(["accessNotConfigured", "SERVICE_DISABLED"]);

// `error.errors[].reason` (Drive v3) plus `error.details[].reason` (newer ErrorInfo shape).
function errorReasons(body: unknown): string[] {
  const error = (body as { error?: { errors?: unknown; details?: unknown } } | null)?.error;
  const out: string[] = [];
  for (const list of [error?.errors, error?.details]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const reason = (entry as { reason?: unknown } | null)?.reason;
      if (typeof reason === "string") out.push(reason);
    }
  }
  return out;
}

/** Maps a Drive error response to a typed error. Never echoes Google's body. */
export function driveError(status: number, body: unknown): Error {
  if (status === 401) return new DriveAuthError();
  if (status === 404) return new DriveNotFoundError();
  if (status === 403) {
    const reasons = errorReasons(body);
    const has = (set: ReadonlySet<string>) => reasons.some((reason) => set.has(reason));
    if (has(SETUP_REASONS)) return new DriveSetupError("api_disabled");
    if (has(SCOPE_REASONS)) return new DriveAuthError("drive scope missing");
    if (has(RATE_REASONS)) return new DriveTransientError("drive rate limited", 403);
    if (reasons.includes("appNotAuthorizedToFile") || reasons.includes("notFound")) return new DriveNotFoundError();
    if (reasons.includes("exportSizeLimitExceeded")) return new DriveUnreadableError("too_large");
    if (has(NO_DOWNLOAD_REASONS)) return new DriveUnreadableError("no_download");
    if (reasons.includes("domainPolicy")) return new DriveAccessDeniedError("admin_policy");
    return new DriveAccessDeniedError("not_shared");
  }
  if (status === 429 || status >= 500) return new DriveTransientError(`drive (${status})`, status);
  return new Error(`drive ${status}`);
}

/** google_drive_audit outcomes this module can produce. */
export type DriveAuditOutcome =
  | "ok"
  | "not_found"
  | "too_large"
  | "unsupported"
  | "drive_auth"
  | "drive_http"
  | "drive_unreachable"
  | "error";

/** How a failed read is recorded in google_drive_audit. */
export function auditOutcomeFor(error: unknown): { outcome: DriveAuditOutcome; driveStatus: number | null } {
  if (error instanceof DriveNotFoundError) return { outcome: "not_found", driveStatus: 404 };
  if (error instanceof DriveAuthError) return { outcome: "drive_auth", driveStatus: 401 };
  if (error instanceof DriveUnreadableError) {
    return error.reason === "no_download"
      ? { outcome: "drive_http", driveStatus: 403 }
      : { outcome: error.reason, driveStatus: null };
  }
  if (error instanceof DriveAccessDeniedError || error instanceof DriveSetupError) {
    return { outcome: "drive_http", driveStatus: 403 };
  }
  if (error instanceof DriveTransientError) {
    return error.status === null
      ? { outcome: "drive_unreachable", driveStatus: null }
      : { outcome: "drive_http", driveStatus: error.status };
  }
  return { outcome: "error", driveStatus: null };
}

// ---------------------------------------------------------------------------
// The student's grant: token endpoint calls (fetch injected)
// ---------------------------------------------------------------------------

export interface ClientCredentials {
  clientId: string;
  clientSecret: string;
}

export interface TokenGrant {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  /** Present on a code exchange (access_type=offline + prompt=consent); usually absent on refresh. */
  refreshToken: string | null;
  scopes: string[];
  email: string | null;
}

export function parseScopes(scope: unknown): string[] {
  if (typeof scope !== "string") return [];
  return scope.split(" ").map((s) => s.trim()).filter(Boolean);
}

function base64UrlDecode(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return atob(padded);
}

/**
 * The email claim of an ID token that came straight from Google's token
 * endpoint over TLS. OIDC allows skipping the signature check in that case,
 * and the email is only shown back to its owner as "Connected as …".
 */
export function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(parts[1]!)) as { email?: unknown } | null;
    const email = typeof payload?.email === "string" ? payload.email.trim() : "";
    return email && email.length <= 320 ? email : null;
  } catch {
    return null;
  }
}

async function postForm(
  fetchFn: FetchLike,
  url: string,
  params: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    // The thrown error can't carry the form (it holds secrets), so it's dropped.
    throw new DriveTransientError("google token endpoint unreachable");
  }
  const body: unknown = await response.json().catch(() => ({}));
  return {
    status: response.status,
    body: body && typeof body === "object" ? (body as Record<string, unknown>) : {},
  };
}

function grantFrom(status: number, body: Record<string, unknown>): TokenGrant {
  if (status >= 200 && status < 300 && typeof body.access_token === "string" && body.access_token) {
    return {
      accessToken: body.access_token,
      expiresIn: typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600,
      refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null,
      scopes: parseScopes(body.scope),
      email: emailFromIdToken(body.id_token),
    };
  }
  const code = typeof body.error === "string" ? body.error : "";
  // invalid_grant: the code was used or expired, or the refresh token was
  // revoked or expired (grants from a Testing-status app last 7 days).
  if (code === "invalid_grant") throw new DriveAuthError("google invalid_grant");
  if (code === "invalid_client" || code === "unauthorized_client") throw new DriveSetupError("client");
  if (status === 429 || status >= 500) throw new DriveTransientError(`google token endpoint ${status}`, status);
  // Only Google's error code, never its body: it can echo the request.
  throw new Error(`google token endpoint ${status}${code ? ` ${code}` : ""}`);
}

/** Trades the authorization code from Google's redirect for a grant (PKCE). */
export async function exchangeCode(
  fetchFn: FetchLike,
  creds: ClientCredentials,
  input: { code: string; codeVerifier: string; redirectUri: string },
): Promise<TokenGrant> {
  const { status, body } = await postForm(fetchFn, TOKEN_URL, {
    grant_type: "authorization_code",
    code: input.code,
    code_verifier: input.codeVerifier,
    redirect_uri: input.redirectUri,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
  });
  return grantFrom(status, body);
}

export async function refreshAccessToken(
  fetchFn: FetchLike,
  creds: ClientCredentials,
  refreshToken: string,
): Promise<TokenGrant> {
  const { status, body } = await postForm(fetchFn, TOKEN_URL, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
  });
  return grantFrom(status, body);
}

/** Revokes the grant at Google (revoking the refresh token ends the whole grant). True if Google confirmed. */
export async function revokeToken(fetchFn: FetchLike, token: string): Promise<boolean> {
  try {
    const { status } = await postForm(fetchFn, REVOKE_URL, { token });
    return status >= 200 && status < 300;
  } catch {
    return false;
  }
}

/** True while a cached access token has more than `skewMs` left. */
export function accessTokenFresh(expiresAt: string | null | undefined, now: Date, skewMs = 60_000): boolean {
  if (!expiresAt) return false;
  const at = Date.parse(expiresAt);
  return Number.isFinite(at) && at - now.getTime() > skewMs;
}

/**
 * The redirect URI a connect may exchange a code for: Polya's callback path on
 * an https origin, or on http://localhost / 127.0.0.1 for local development.
 * Google separately requires the exact URI to be registered on the client.
 */
export function isConnectRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 300) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.pathname !== CONNECT_CALLBACK_PATH || url.search || url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return url.hostname.includes(".");
  if (url.protocol === "http:") return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  return false;
}

// ---------------------------------------------------------------------------
// Drive v3 reads
// ---------------------------------------------------------------------------

/** The X-Goog-Drive-Resource-Keys header value for files that need one, or null. */
export function resourceKeyHeader(pairs: ReadonlyArray<readonly [string, string | undefined]>): string | null {
  const parts = pairs.filter(([, key]) => key).map(([id, key]) => `${id}/${key}`);
  return parts.length ? parts.join(",") : null;
}

const METADATA_FIELDS =
  "id,name,mimeType,modifiedTime,size,resourceKey,shortcutDetails(targetId,targetResourceKey),exportLinks";

function fileUrl(id: string): string {
  return `${DRIVE_FILES_URL}/${encodeURIComponent(id)}`;
}

export function driveMetadataUrl(id: string): string {
  const params = new URLSearchParams({ fields: METADATA_FIELDS, supportsAllDrives: "true" });
  return `${fileUrl(id)}?${params}`;
}

export function driveDownloadUrl(id: string): string {
  return `${fileUrl(id)}?${new URLSearchParams({ alt: "media", supportsAllDrives: "true" })}`;
}

export function driveExportUrl(id: string, mimeType: string): string {
  return `${fileUrl(id)}/export?${new URLSearchParams({ mimeType })}`;
}

/** One file's metadata as fetchPdf reports it. */
export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string | null;
  shortcutTargetId: string | null;
}

export interface DrivePdf {
  bytes: Uint8Array;
  meta: DriveFileMeta;
}

/**
 * The access token for each request: a fixed token (a 401 is final), or a
 * function that can refresh (a 401 refreshes once and retries).
 */
export type AccessTokenSource = string | ((opts: { forceRefresh: boolean }) => Promise<string>);

export interface DriveClient {
  /** A PDF, Slides deck or Doc as PDF bytes; anything else is DriveUnreadableError("unsupported"). */
  fetchPdf(fileId: string, opts?: { maxBytes?: number; resourceKey?: string }): Promise<DrivePdf>;
}

interface RawFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: number;
  resourceKey?: string;
  shortcutTargetId?: string;
  shortcutTargetResourceKey?: string;
  exportLinks: Record<string, string>;
}

function str(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
}

/** A Drive files resource with only the fields we use, type-checked; null if it has no usable id. */
function rawFile(json: unknown): RawFile | null {
  if (!json || typeof json !== "object") return null;
  const raw = json as Record<string, unknown>;
  const id = str(raw.id, 200);
  if (!isDriveId(id)) return null;
  const shortcut = raw.shortcutDetails as Record<string, unknown> | undefined;
  const size = Number(raw.size);
  const exportLinks: Record<string, string> = {};
  if (raw.exportLinks && typeof raw.exportLinks === "object") {
    for (const [type, link] of Object.entries(raw.exportLinks as Record<string, unknown>)) {
      if (typeof link === "string") exportLinks[type] = link;
    }
  }
  const targetId = str(shortcut?.targetId, 200);
  return {
    id,
    name: (str(raw.name, 10_000) ?? id).slice(0, 300),
    mimeType: str(raw.mimeType, 255) ?? "",
    modifiedTime: str(raw.modifiedTime, 64),
    size: raw.size !== undefined && Number.isFinite(size) && size >= 0 ? size : undefined,
    resourceKey: str(raw.resourceKey, 100),
    shortcutTargetId: isDriveId(targetId) ? targetId : undefined,
    shortcutTargetResourceKey: str(shortcut?.targetResourceKey, 100),
    exportLinks,
  };
}

function toFileMeta(raw: RawFile): DriveFileMeta {
  return {
    id: raw.id,
    name: raw.name,
    mimeType: raw.mimeType,
    modifiedTime: raw.modifiedTime ?? null,
    shortcutTargetId: raw.shortcutTargetId ?? null,
  };
}

/** A Drive client reading as whoever `token` belongs to. */
export function createDriveClient(fetchFn: FetchLike, token: AccessTokenSource): DriveClient {
  const canRefresh = typeof token === "function";
  const accessToken = (forceRefresh: boolean): Promise<string> =>
    typeof token === "function" ? token({ forceRefresh }) : Promise.resolve(token);

  async function get(
    url: string,
    accept: string,
    keys: ReadonlyArray<readonly [string, string | undefined]>,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${await accessToken(attempt > 0)}`,
        Accept: accept,
      };
      const keyHeader = resourceKeyHeader(keys);
      if (keyHeader) headers["X-Goog-Drive-Resource-Keys"] = keyHeader;

      let response: Response;
      try {
        response = await fetchFn(url, { method: "GET", headers, signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
      } catch (error) {
        throw new DriveTransientError(`drive unreachable: ${String(error).slice(0, 200)}`);
      }
      if (response.ok) return response;
      if (response.status === 401 && attempt === 0 && canRefresh) {
        await response.body?.cancel().catch(() => {});
        continue; // the token expired early or was revoked: refresh once
      }
      const body: unknown = await response.json().catch(() => null);
      throw driveError(response.status, body);
    }
  }

  async function readBody(response: Response, maxBytes: number): Promise<Uint8Array> {
    try {
      return await readCapped(response, maxBytes);
    } catch (error) {
      if (error instanceof ResponseTooLargeError) throw new DriveUnreadableError("too_large");
      throw new DriveTransientError(`drive read failed: ${String(error).slice(0, 200)}`);
    }
  }

  async function metadata(id: string, resourceKey?: string): Promise<RawFile> {
    const response = await get(driveMetadataUrl(id), "application/json", [[id, resourceKey]]);
    const raw = rawFile(await response.json().catch(() => null));
    if (!raw) throw new DriveTransientError("drive metadata shape");
    return raw;
  }

  // Follows a shortcut once; a shortcut to a shortcut is left as-is.
  async function resolve(id: string, resourceKey?: string): Promise<RawFile> {
    const raw = await metadata(id, resourceKey);
    if (raw.mimeType === GOOGLE_SHORTCUT_MIME && raw.shortcutTargetId) {
      return metadata(raw.shortcutTargetId, raw.shortcutTargetResourceKey);
    }
    return raw;
  }

  async function exportBytes(raw: RawFile, mimeType: string, maxBytes: number): Promise<Uint8Array> {
    const keys = [[raw.id, raw.resourceKey]] as const;
    let response: Response;
    try {
      response = await get(driveExportUrl(raw.id, mimeType), mimeType, keys);
    } catch (error) {
      // files.export stops at 10 MB. The Docs editors' own export link has no
      // such limit and takes the same token; only Google's docs host gets it.
      const link = raw.exportLinks[mimeType];
      const tooBig = error instanceof DriveUnreadableError && error.reason === "too_large";
      if (!tooBig || !link || !isDocsExportLink(link)) throw error;
      response = await get(link, mimeType, keys);
    }
    return readBody(response, maxBytes);
  }

  async function download(raw: RawFile, maxBytes: number): Promise<Uint8Array> {
    if (raw.size !== undefined && raw.size > maxBytes) throw new DriveUnreadableError("too_large");
    return readBody(await get(driveDownloadUrl(raw.id), "*/*", [[raw.id, raw.resourceKey]]), maxBytes);
  }

  return {
    async fetchPdf(fileId, opts = {}) {
      const maxBytes = opts.maxBytes ?? MAX_GOOGLE_FILE_BYTES;
      const raw = await resolve(fileId, opts.resourceKey);
      let bytes: Uint8Array;
      if (raw.mimeType === PDF_MIME) bytes = await download(raw, maxBytes);
      else if (raw.mimeType === GOOGLE_SLIDES_MIME || raw.mimeType === GOOGLE_DOC_MIME) {
        bytes = await exportBytes(raw, PDF_MIME, maxBytes);
      } else throw new DriveUnreadableError("unsupported");
      if (!looksLikePdf(bytes)) throw new DriveUnreadableError("unsupported");
      return { bytes, meta: toFileMeta(raw) };
    },
  };
}

function isDocsExportLink(link: string): boolean {
  try {
    const url = new URL(link);
    return url.protocol === "https:" && url.hostname === "docs.google.com";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Wiring pieces for drive-grant.ts, kept pure so Node tests cover them.
// ---------------------------------------------------------------------------

export interface GrantTokenDeps {
  fetch: FetchLike;
  credentials: ClientCredentials;
  /** The stored refresh token, decrypted on demand. */
  refreshToken(): Promise<string>;
  /** The cached access token from the store, if one was saved. */
  cached?: { expiresAt: string | null; accessToken(): Promise<string> } | null;
  /** Persists a refreshed access token (best effort; failures are the caller's to log). */
  save(grant: TokenGrant, expiresAt: string): Promise<void>;
  /** Google says the grant is gone (revoked, or a Testing-status grant past 7 days): forget it. */
  drop(): Promise<void>;
  now?: () => Date;
}

/**
 * An AccessTokenSource for a stored grant: uses the cached access token while
 * it has a minute left, otherwise refreshes (one refresh in flight at a time)
 * and saves the new token. `forceRefresh` (after a 401) always refreshes. A
 * dead grant is dropped and surfaces as DriveAuthError.
 */
export function grantTokenSource(deps: GrantTokenDeps): (opts: { forceRefresh: boolean }) => Promise<string> {
  const now = deps.now ?? (() => new Date());
  let current: { token: string; expiresAt: string } | null = null;
  let storedCache = deps.cached ?? null;
  let inFlight: Promise<string> | null = null;

  async function refresh(): Promise<string> {
    let grant: TokenGrant;
    try {
      grant = await refreshAccessToken(deps.fetch, deps.credentials, await deps.refreshToken());
    } catch (error) {
      if (error instanceof DriveAuthError) await deps.drop();
      throw error;
    }
    const expiresAt = new Date(now().getTime() + grant.expiresIn * 1000).toISOString();
    current = { token: grant.accessToken, expiresAt };
    await deps.save(grant, expiresAt);
    return grant.accessToken;
  }

  return async ({ forceRefresh }) => {
    if (!forceRefresh) {
      if (current && accessTokenFresh(current.expiresAt, now())) return current.token;
      if (!current && storedCache && accessTokenFresh(storedCache.expiresAt, now())) {
        const token = await storedCache.accessToken();
        current = { token, expiresAt: storedCache.expiresAt! };
        return token;
      }
    }
    storedCache = null;
    inFlight ??= refresh().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}

export interface DriveAuditSink {
  /** Inserts a "started" row and returns its id, or null when it couldn't be written. */
  start(entry: { action: "read"; fileId: string }): Promise<number | null>;
  finish(
    id: number,
    result: { outcome: DriveAuditOutcome; driveStatus: number | null; mimeType: string | null; bytes: number | null },
  ): Promise<void>;
}

/**
 * Wraps a client so every file read writes a google_drive_audit row first. If
 * the row can't be written the read doesn't happen (fails closed, retryable).
 */
export function auditDriveClient(base: DriveClient, sink: DriveAuditSink): DriveClient {
  return {
    async fetchPdf(fileId, opts) {
      // google_drive_audit.file_id only takes Drive ids; anything else can't be one.
      if (!isDriveId(fileId)) throw new DriveNotFoundError("drive: not a Drive id");
      const id = await sink.start({ action: "read", fileId });
      if (id === null) throw new DriveTransientError("drive audit unavailable");
      try {
        const pdf = await base.fetchPdf(fileId, opts);
        await sink.finish(id, {
          outcome: "ok",
          driveStatus: 200,
          mimeType: pdf.meta.mimeType,
          bytes: pdf.bytes.byteLength,
        });
        return pdf;
      } catch (error) {
        await sink.finish(id, { ...auditOutcomeFor(error), mimeType: null, bytes: null });
        throw error;
      }
    },
  };
}
