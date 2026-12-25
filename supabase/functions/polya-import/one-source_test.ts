// One file at a time: trying a file again, and removing an upload Polya
// couldn't read. Exercised through the real handler against a fake backend.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/polya-import/
import { assertEquals } from "jsr:@std/assert@1";
import { authRoute, jsonResponse, loadHandler, postJson, rpcName, setBackend, TEST_USER_ID } from "../_shared/test-serve.ts";

const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const URL_ = "http://polya.test/functions/v1/polya-import";
const COURSE_ID = "00000000-0000-4000-8000-0000000000c1";
const SOURCE_ID = "00000000-0000-4000-8000-0000000000a1";
const FILE = `${TEST_USER_ID}/uploads/11111111-1111-4111-8111-111111111111.pdf`;

type Call = { method: string; table: string; query: URLSearchParams };
const OTHER_ID = "00000000-0000-4000-8000-0000000000a2";

function backend(rows: { deleted?: unknown[]; failed?: { id: string }[]; samePath?: unknown[] }) {
  const calls: Call[] = [];
  const removed: string[] = [];
  setBackend(async (url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (rpcName(url)) return jsonResponse(true);
    if (url.pathname.startsWith("/storage/v1/object/")) {
      removed.push(...((await request.json()) as { prefixes: string[] }).prefixes);
      return jsonResponse([]);
    }
    const table = url.pathname.replace("/rest/v1/", "");
    calls.push({ method: request.method, table, query: url.searchParams });
    if (request.method === "GET" && table === "polya_courses") return jsonResponse({ id: COURSE_ID });
    if (request.method === "DELETE" && table === "polya_sources") return jsonResponse(rows.deleted ?? []);
    if (request.method === "GET" && url.searchParams.has("storage_path")) return jsonResponse(rows.samePath ?? []);
    if (request.method === "GET" && table === "polya_sources") return jsonResponse(rows.failed ?? []);
    return jsonResponse([]);
  });
  return { calls, removed };
}

Deno.test("removing a file deletes only the caller's own unread upload, then its stored copy", async () => {
  const { calls, removed } = backend({ deleted: [{ storage_path: FILE }] });
  const response = await handler(postJson(URL_, { action: "remove_source", course_id: COURSE_ID, source_id: SOURCE_ID }));
  assertEquals(response.status, 200);
  await response.body?.cancel();
  const { query } = calls.find((call) => call.method === "DELETE" && call.table === "polya_sources")!;
  assertEquals(query.get("id"), `eq.${SOURCE_ID}`);
  assertEquals(query.get("user_id"), `eq.${TEST_USER_ID}`);
  assertEquals(query.get("course_id"), `eq.${COURSE_ID}`);
  assertEquals(query.get("status"), "in.(failed,needs_ocr)");
  assertEquals(query.get("origin"), "in.(upload_file,upload_transcript)");
  assertEquals(removed, [FILE]);
});

Deno.test("a file that isn't the caller's, or is already read, is left alone", async () => {
  const { removed } = backend({ deleted: [] });
  const response = await handler(postJson(URL_, { action: "remove_source", course_id: COURSE_ID, source_id: SOURCE_ID }));
  assertEquals(response.status, 404);
  await response.body?.cancel();
  assertEquals(removed, []);
});

Deno.test("a read file goes only when the page asks for that, still only the caller's own upload", async () => {
  const { calls, removed } = backend({ deleted: [{ storage_path: FILE }] });
  const response = await handler(
    postJson(URL_, { action: "remove_source", course_id: COURSE_ID, source_id: SOURCE_ID, read: true }),
  );
  assertEquals(response.status, 200);
  await response.body?.cancel();
  const { query } = calls.find((call) => call.method === "DELETE" && call.table === "polya_sources")!;
  assertEquals(query.get("status"), "in.(ready,failed,needs_ocr)");
  assertEquals(query.get("user_id"), `eq.${TEST_USER_ID}`);
  assertEquals(query.get("course_id"), `eq.${COURSE_ID}`);
  assertEquals(query.get("origin"), "in.(upload_file,upload_transcript)");
  assertEquals(removed, [FILE]);
});

Deno.test("a stored copy another entry still uses is kept", async () => {
  const { removed } = backend({ deleted: [{ storage_path: FILE }], samePath: [{ id: OTHER_ID }] });
  const response = await handler(postJson(URL_, { action: "remove_source", course_id: COURSE_ID, source_id: SOURCE_ID }));
  assertEquals(response.status, 200);
  await response.body?.cancel();
  assertEquals(removed, []);
});

Deno.test("only the named files are tried again; with none named, every unread file", async () => {
  for (const [source_ids, expected] of [[[SOURCE_ID], [SOURCE_ID]], [undefined, [SOURCE_ID, OTHER_ID]]]) {
    const { calls } = backend({ failed: [{ id: SOURCE_ID }, { id: OTHER_ID }] });
    const response = await handler(postJson(URL_, { action: "retry_failed", course_id: COURSE_ID, source_ids }));
    assertEquals(response.status, 200);
    await response.body?.cancel();
    const requeue = calls.find((call) => call.method === "PATCH" && call.table === "polya_sources");
    assertEquals(requeue?.query.get("id"), `in.(${expected!.join(",")})`);
    assertEquals(requeue?.query.get("status"), "in.(failed,needs_ocr)");
  }
});

Deno.test("a malformed file id is refused before the database", async () => {
  for (const body of [{ action: "remove_source", source_id: "x,y", read: true }, { action: "replace_source", source_id: "x,y" }, { action: "retry_failed", source_ids: "x" }]) {
    const { calls } = backend({});
    const response = await handler(postJson(URL_, { ...body, course_id: COURSE_ID }));
    assertEquals(response.status, 400);
    await response.body?.cancel();
    assertEquals(calls.filter((call) => call.table === "polya_sources").length, 0);
  }
});
