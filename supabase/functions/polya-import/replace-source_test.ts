// `replace_source`: a new copy of one of the student's own files is taken in,
// to take its place once read (replace-passages_test.ts covers the reading). Exercised through the real handler against a fake backend that holds
// two students' files and applies every filter, as the database would.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/polya-import/
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { PDFDocument } from "https://esm.sh/pdf-lib@1.17.1";
import {
  authRoute, jsonResponse, loadHandler, postJson, rpcName, setBackend, TEST_ANON_JWT, TEST_USER_ID,
} from "../_shared/test-serve.ts";

const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const URL_ = "http://polya.test/functions/v1/polya-import";
const COURSE = "00000000-0000-4000-8000-0000000000c1";
const OTHER_COURSE = "00000000-0000-4000-8000-0000000000c2";
const OTHER_USER = "00000000-0000-4000-8000-000000000002";
const MINE = "00000000-0000-4000-8000-0000000000a1";
const THEIRS = "00000000-0000-4000-8000-0000000000a2";
const CANVAS = "00000000-0000-4000-8000-0000000000a3";
const OLD = `${TEST_USER_ID}/uploads/11111111-1111-4111-8111-111111111111.pdf`;
const NEW = `${TEST_USER_ID}/uploads/22222222-2222-4222-8222-222222222222.pdf`;
const COPY = "00000000-0000-4000-8000-0000000000a4";
const EARLIER = `${TEST_USER_ID}/uploads/33333333-3333-4333-8333-333333333333.pdf`;
const NEW_TEXT = NEW.replace(".pdf", ".txt");

async function pdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 200]);
  return await doc.save();
}
const GOOD = await pdf(2);

type Row = Record<string, unknown>;
const row = (over: Row): Row => ({
  id: MINE, user_id: TEST_USER_ID, course_id: COURSE, origin: "upload_file", source_kind: "pdf", title: "Lecture 7",
  status: "ready", storage_path: OLD, content_role: "material", chunks_embedded: 12, content_sha256: "old", ...over,
});

function backend(bytes: Uint8Array | string, over: Row = {}, { taken = false, copy = null as Row | null } = {}) {
  const rows = [
    row(over),
    row({ id: THEIRS, user_id: OTHER_USER, storage_path: `${OTHER_USER}/uploads/x.pdf` }),
    row({ id: CANVAS, origin: "canvas_file", storage_path: "canvas.pdf" }),
    ...(copy ? [row({ id: COPY, canvas_id: `replaces:${MINE}`, storage_path: EARLIER, ...copy })] : []),
  ];
  const stored = new Set([OLD, NEW, NEW_TEXT, EARLIER]);
  const state = { rows, stored, importing: 0, kicked: 0 };
  const matching = (params: URLSearchParams) =>
    rows.filter((r) => [...params].every(([key, value]) => {
      if (["select", "limit"].includes(key)) return true;
      if (value.startsWith("like.")) return String(r[key] ?? "").startsWith(value.slice(5, -1));
      const list = value.match(/^in\.\((.*)\)$/);
      return list ? list[1]!.split(",").includes(String(r[key])) : `eq.${r[key]}` === value;
    }));
  setBackend(async (url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (rpcName(url)) return jsonResponse(true);
    if (url.pathname === "/functions/v1/polya-import") {
      state.kicked++;
      return jsonResponse({ ok: true }, 202);
    }
    if (url.pathname.startsWith("/storage/v1/object/list/")) {
      const { search } = await request.json();
      const found = [...stored].some((path) => path.endsWith(`/${search}`));
      return jsonResponse(found ? [{ name: search, metadata: { size: bytes.length } }] : []);
    }
    if (url.pathname.startsWith("/storage/v1/object/")) {
      if (request.method === "DELETE") {
        for (const path of ((await request.json()) as { prefixes: string[] }).prefixes) stored.delete(path);
        return jsonResponse([]);
      }
      return new Response(bytes as BodyInit);
    }
    if (url.pathname === "/rest/v1/polya_courses") {
      if (request.method === "PATCH") state.importing++;
      const owned = url.searchParams.get("id") === `eq.${COURSE}` || url.searchParams.get("id") === `eq.${OTHER_COURSE}`;
      return jsonResponse(owned ? [{ id: COURSE }] : []);
    }
    const found = matching(url.searchParams);
    if (request.method === "PATCH") {
      const patch = await request.json();
      for (const r of found) Object.assign(r, patch);
    }
    if (request.method === "DELETE") for (const r of found) rows.splice(rows.indexOf(r), 1);
    if (request.method === "POST") {
      const added = { id: COPY, status: "queued", ...await request.json() };
      if (taken) return jsonResponse({ code: "23505", message: "duplicate" }, 409);
      rows.push(added);
      return jsonResponse([added], 201);
    }
    return jsonResponse(found);
  });
  return state;
}

async function replace(over: Row = {}) {
  const response = await handler(postJson(URL_, {
    action: "replace_source", course_id: COURSE, source_id: MINE, storage_path: NEW, title: "Lecture 7 v2", kind: "pdf", ...over,
  }));
  return { status: response.status, body: await response.json() };
}

Deno.test("a new copy is read on its own, and the old file isn't touched", async () => {
  const state = backend(GOOD);
  const before = structuredClone(state.rows);
  assertEquals(await replace(), { status: 200, body: { source_id: MINE } });
  assertEquals(state.rows.slice(0, 3), before);
  const { user_id, course_id, canvas_id, title, storage_path, status } = state.rows[3]!;
  assertEquals([user_id, course_id, canvas_id, title, storage_path, status], [TEST_USER_ID, COURSE, `replaces:${MINE}`, "Lecture 7 v2", NEW, "queued"]);
  assertEquals([state.stored.has(OLD), state.stored.has(NEW)], [true, true]);
  assertEquals([state.importing, state.kicked], [1, 1]);
});

Deno.test("another student's file, another course's file and an imported one are never touched", async () => {
  for (const over of [{ source_id: THEIRS }, { source_id: CANVAS }, { course_id: OTHER_COURSE }]) {
    const state = backend(GOOD);
    const before = structuredClone(state.rows);
    const { status, body } = await replace(over);
    assertEquals([status, body.code], [404, "not_found"]);
    assertEquals(state.rows, before);
    assertEquals(state.stored.has(OLD), true);
    assertEquals(state.stored.has(NEW), false, "the refused copy isn't left in the student's storage");
  }
});

Deno.test("a path in someone else's folder is refused before any file is looked up", async () => {
  const state = backend(GOOD);
  const { status } = await replace({ storage_path: `${OTHER_USER}/uploads/22222222-2222-4222-8222-222222222222.pdf` });
  assertEquals([status, state.rows[0]!.storage_path, state.stored.size], [400, OLD, 4]);
});

Deno.test("a copy that can't be read changes nothing, so the good one stays", async () => {
  const cases: [Uint8Array | string, Row, string][] = [
    ["not a pdf at all", {}, "couldn't be opened as a PDF"],
    [GOOD.slice(0, 40), {}, "couldn't be opened as a PDF"],
    [await pdf(301), {}, "over 300 pages"],
    ["", { storage_path: NEW_TEXT, kind: "transcript_txt" }, "Couldn't read any text"],
  ];
  for (const [bytes, over, message] of cases) {
    const state = backend(bytes);
    const before = structuredClone(state.rows);
    const { status, body } = await replace(over);
    assertEquals(status, 400);
    assertStringIncludes(body.error, message);
    assertEquals(state.rows, before);
    assertEquals(state.stored.has(OLD), true);
  }
});

Deno.test("a file being read, or already getting a new copy, isn't replaced", async () => {
  const cases: Parameters<typeof backend>[] = [
    [GOOD, { status: "parsing" }],
    [GOOD, {}, { copy: { status: "parsing" } }],
    [GOOD, {}, { taken: true }],
  ];
  for (const setup of cases) {
    const state = backend(...setup);
    const before = structuredClone(state.rows);
    const { status, body } = await replace();
    assertEquals([status, body.code], [409, "conflict"]);
    assertEquals(state.rows, before);
    assertEquals([state.stored.has(OLD), state.stored.has(NEW)], [true, false]);
  }
});

Deno.test("a new copy takes over from one that couldn't be read", async () => {
  const state = backend(GOOD, {}, { copy: { status: "needs_ocr" } });
  assertEquals((await replace()).status, 200);
  assertEquals(state.rows.slice(3).map((r) => r.storage_path), [NEW]);
  assertEquals([state.stored.has(OLD), state.stored.has(EARLIER)], [true, false]);
});

Deno.test("asking again after a lost reply is fine and adds one copy", async () => {
  const state = backend(GOOD);
  await replace();
  assertEquals((await replace()).status, 200);
  assertEquals([state.rows.length, state.stored.has(NEW), state.kicked], [4, true, 1]);
});

Deno.test("a new copy named as an answer key is one", async () => {
  const state = backend(GOOD);
  await replace({ title: "hw3 solutions" });
  assertEquals([state.rows[0]!.content_role, state.rows[3]!.content_role], ["material", "solution_key"]);
});

Deno.test("a new copy of an answer key is one, whatever it's named", async () => {
  for (const old of [{ content_role: "solution_key" }, { title: "hw3 solutions" }]) {
    const state = backend(GOOD, old);
    await replace({ title: "scan 12" });
    assertEquals(state.rows[3]!.content_role, "solution_key");
  }
});

Deno.test("a photo needs an account here too", async () => {
  const state = backend(GOOD);
  const request = postJson(URL_, {
    action: "replace_source", course_id: COURSE, source_id: MINE, storage_path: NEW.replace(".pdf", ".jpg"), title: "x", kind: "image",
  });
  request.headers.set("Authorization", `Bearer ${TEST_ANON_JWT}`);
  const response = await handler(request);
  await response.body?.cancel();
  assertEquals([response.status, state.rows[0]!.storage_path], [401, OLD]);
});
