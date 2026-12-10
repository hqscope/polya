// The database half of keeping one large-PDF upload across OCR batches:
// reuse only for the same bytes and while fresh, the primary key as the lock,
// release deleting the row before the upload, and every database error
// falling back to the old one-upload-per-batch behaviour. A small in-memory
// PostgREST stands in for polya_source_ocr_files.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/_shared/ocr-uploads_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

// ocr.ts reads the key when it loads, so set it before importing.
Deno.env.set("ANTHROPIC_API_KEY", "test-key");
const { ocrFileStore, releaseOcrFiles, OCR_FILES_TABLE } = await import("./ocr-uploads.ts");

type Row = { source_id: string; user_id: string; file_id: string; content_sha256: string; uploaded_at: string };

const SOURCE = { id: "00000000-0000-4000-8000-0000000000a1", user_id: "00000000-0000-4000-8000-000000000001" };
const NOW = Date.parse("2026-11-15T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

/** A PostgREST that understands eq./in. filters on one table; `broken` answers every call with an error. */
function fakeDb(rows: Row[], opts: { broken?: boolean } = {}) {
  const log: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    log.push(`${request.method} ${url.pathname.replace("/rest/v1/", "")}`);
    if (opts.broken) return json({ code: "42P01", message: `relation "${OCR_FILES_TABLE}" does not exist` }, 404);
    const filters = [...url.searchParams.entries()].filter(([key]) => !["select", "on_conflict"].includes(key));
    const matches = (row: Row) =>
      filters.every(([column, value]) => {
        const cell = String(row[column as keyof Row]);
        if (value.startsWith("eq.")) return cell === value.slice(3);
        if (value.startsWith("in.(")) return value.slice(4, -1).split(",").map((v) => v.replace(/"/g, "")).includes(cell);
        return true;
      });
    const asObject = (request.headers.get("accept") ?? "").includes("vnd.pgrst.object");
    switch (request.method) {
      case "GET": {
        const found = rows.filter(matches);
        if (asObject) return found.length ? json(found[0]) : json({ code: "PGRST116", message: "0 rows" }, 406);
        return json(found);
      }
      case "POST": {
        const body = (await request.json()) as Row | Row[];
        const inserted: Row[] = [];
        for (const row of Array.isArray(body) ? body : [body]) {
          if (rows.some((r) => r.source_id === row.source_id)) continue; // ignore-duplicates
          const stored = { ...row, uploaded_at: row.uploaded_at ?? new Date(NOW).toISOString() };
          rows.push(stored);
          inserted.push(stored);
        }
        return json(inserted, 201);
      }
      case "PATCH": {
        const patch = (await request.json()) as Partial<Row>;
        const hit = rows.filter(matches);
        for (const row of hit) Object.assign(row, patch);
        return json(hit);
      }
      case "DELETE": {
        const hit = rows.filter(matches);
        for (const row of hit) rows.splice(rows.indexOf(row), 1);
        return json(hit);
      }
    }
    return json({ message: "unexpected" }, 500);
  };
  const client = createClient("http://db.test", "service-key", {
    auth: { persistSession: false },
    global: { fetch: fetchImpl as typeof fetch },
  });
  return { client, log, rows };
}

/** Records Files API deletes; `fail` makes them error. */
function fakeFilesApi(opts: { fail?: boolean } = {}) {
  const deleted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://api.anthropic.com/v1/files/") || init?.method !== "DELETE") {
      throw new Error(`unexpected fetch ${url}`);
    }
    deleted.push(url.split("/").pop()!);
    if (opts.fail) return Promise.reject(new Error("network down"));
    return Promise.resolve(new Response("{}", { status: 200 }));
  }) as typeof fetch;
  return { deleted, restore: () => (globalThis.fetch = realFetch) };
}

const row = (overrides: Partial<Row> = {}): Row => ({
  source_id: SOURCE.id,
  user_id: SOURCE.user_id,
  file_id: "file_kept",
  content_sha256: "sha-a",
  uploaded_at: minutesAgo(5),
  ...overrides,
});

Deno.test("load: a fresh upload of the same bytes is reused", async () => {
  const db = fakeDb([row()]);
  const files = fakeFilesApi();
  try {
    assertEquals(await ocrFileStore(db.client, SOURCE, "sha-a", () => NOW).load(), "file_kept");
    assertEquals(files.deleted, []);
  } finally {
    files.restore();
  }
});

Deno.test("load: other bytes or a nearly expired upload is released, not reused", async () => {
  for (const stale of [row({ content_sha256: "sha-old" }), row({ uploaded_at: minutesAgo(55) })]) {
    const db = fakeDb([stale]);
    const files = fakeFilesApi();
    try {
      assertEquals(await ocrFileStore(db.client, SOURCE, "sha-a", () => NOW).load(), null);
      assertEquals(db.rows, [], "row cleared");
      assertEquals(files.deleted, ["file_kept"]);
    } finally {
      files.restore();
    }
  }
});

Deno.test("save: the first upload is kept; a second worker's is not (the key is the lock)", async () => {
  const db = fakeDb([]);
  const first = ocrFileStore(db.client, SOURCE, "sha-a", () => NOW);
  const second = ocrFileStore(db.client, SOURCE, "sha-a", () => NOW);
  assertEquals(await first.save("file_1"), true);
  assertEquals(await second.save("file_2"), false);
  assertEquals(db.rows.map((r) => r.file_id), ["file_1"]);
});

Deno.test("replace: swaps a gone upload only if the row still names it", async () => {
  const db = fakeDb([row({ file_id: "file_old" })]);
  const store = ocrFileStore(db.client, SOURCE, "sha-a", () => NOW);
  assertEquals(await store.replace("file_old", "file_new"), true);
  assertEquals(db.rows[0]!.file_id, "file_new");
  assertEquals(await store.replace("file_old", "file_newer"), false);
  assertEquals(db.rows[0]!.file_id, "file_new");
});

Deno.test("release: clears the row and deletes the upload; a failed delete still clears the row", async () => {
  for (const fail of [false, true]) {
    const db = fakeDb([row(), row({ source_id: "00000000-0000-4000-8000-0000000000a2", file_id: "file_other" })]);
    const files = fakeFilesApi({ fail });
    try {
      await releaseOcrFiles(db.client, [SOURCE.id]);
      assertEquals(db.rows.map((r) => r.file_id), ["file_other"], "only that source's row");
      assertEquals(files.deleted, ["file_kept"]);
    } finally {
      files.restore();
    }
  }
});

Deno.test("before the migration (table missing): no reuse, no keeping, release is a no-op", async () => {
  const db = fakeDb([], { broken: true });
  const files = fakeFilesApi();
  try {
    const store = ocrFileStore(db.client, SOURCE, "sha-a", () => NOW);
    assertEquals(await store.load(), null);
    assertEquals(await store.save("file_1"), false);
    assertEquals(await store.replace("file_1", "file_2"), false);
    await releaseOcrFiles(db.client, [SOURCE.id]);
    assertEquals(files.deleted, []);
  } finally {
    files.restore();
  }
});
