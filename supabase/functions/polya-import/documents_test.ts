// Word and PowerPoint text, and the Canvas files an import can't read, through
// the real handler against a fake backend and a fake Canvas.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/polya-import/
import { assertEquals } from "jsr:@std/assert@1";
import { authRoute, jsonResponse, loadHandler, postJson, rpcName, setBackend, TEST_USER_ID } from "../_shared/test-serve.ts";
import { encryptToken } from "../_shared/token-crypto.ts";

const KEY = btoa("k".repeat(32));
Deno.env.set("POLYA_TOKEN_KEY", KEY);
const CIPHERTEXT = await encryptToken("test-token", KEY);
const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const COURSE_ID = "00000000-0000-4000-8000-0000000000c1";
const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const post = (body: Record<string, unknown>) =>
  handler(postJson("http://polya.test/functions/v1/polya-import", { course_id: COURSE_ID, ...body }));

async function addDocument(size: number, kind = "document") {
  let saved: Record<string, unknown> | null = null;
  setBackend(async (url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (rpcName(url)) return jsonResponse(true);
    if (url.pathname.startsWith("/storage/v1/object/list/")) {
      return jsonResponse([{ name: `${FILE}.json`, metadata: { size } }]);
    }
    if (url.pathname === "/functions/v1/polya-import") return jsonResponse({ ok: true }, 202);
    if (url.pathname === "/rest/v1/polya_sources") {
      const body = await request.json();
      saved = Array.isArray(body) ? body[0] : body;
      return jsonResponse({ id: "source-1" }, 201);
    }
    return jsonResponse([{ id: COURSE_ID }]);
  });
  const response = await post({ action: "add_upload", storage_path: `${TEST_USER_ID}/uploads/${FILE}.json`, title: "Week 2", kind });
  const body = await response.json();
  return { status: response.status, code: body.code, saved: saved as Record<string, unknown> | null };
}

Deno.test("a document is saved as its own kind, and a transcript still as a transcript", async () => {
  const document = await addDocument(5000);
  assertEquals([document.status, document.saved?.origin, document.saved?.source_kind], [200, "upload_file", "transcript_json"]);
  const transcript = await addDocument(5000, "transcript_json");
  assertEquals([transcript.status, transcript.saved?.origin, transcript.saved?.source_kind], [200, "upload_transcript", "transcript_json"]);
});

Deno.test("a document with more text than the browser sends is refused", async () => {
  const document = await addDocument(5 * 1024 * 1024);
  assertEquals([document.status, document.code, document.saved], [413, "too_large", null]);
});

interface Canvas {
  files?: unknown[] | null;
  items?: unknown[] | null;
  connection?: string | null;
}

async function unread({ files = [], items = [], connection = "d1" }: Canvas) {
  const canvas: string[] = [];
  setBackend((url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (rpcName(url)) return jsonResponse(true);
    if (url.hostname === "canvas.school.edu") {
      canvas.push(url.pathname);
      const denied = jsonResponse({ errors: [{ message: "user not authorized" }] }, 403);
      if (url.pathname.endsWith("/files")) return files ? jsonResponse(files) : denied;
      if (url.pathname.endsWith("/modules")) return items ? jsonResponse([{ id: 1, name: "Week 1", items }]) : denied;
      if (url.pathname.endsWith("/files/9")) return jsonResponse({ id: 9, display_name: "Lab data.xlsx" });
      return jsonResponse([]);
    }
    if (url.pathname === "/rest/v1/canvas_connections") {
      return jsonResponse([{ id: "d1", base_url: "https://canvas.school.edu", status: "active", access_token_ciphertext: CIPHERTEXT }]);
    }
    if (url.pathname === "/rest/v1/polya_courses") {
      const row = { id: COURSE_ID, connection_id: connection, canvas_course_id: "123" };
      return jsonResponse(request.headers.get("accept")?.includes("object") ? row : [row]);
    }
    return jsonResponse(request.headers.get("accept")?.includes("object") ? { id: "audit" } : []);
  });
  const response = await post({ action: "unread_files" });
  return { status: response.status, body: await response.json(), canvas };
}

Deno.test("files Polya can't read are named, with the module they sit in", async () => {
  const { status, body } = await unread({
    files: [
      { id: 1, display_name: "Syllabus.pdf" },
      { id: 2, display_name: "Week 1.pptx" },
      { id: 3, display_name: "logo.png", "content-type": "image/png" },
    ],
    items: [{ id: 5, type: "File", content_id: 9, title: "Lab data" }],
  });
  assertEquals(status, 200);
  assertEquals(body, {
    total: 2,
    pictures: 1,
    files: [
      { id: "2", title: "Week 1.pptx", module_name: null, url: "https://canvas.school.edu/courses/123/files/2" },
      { id: "9", title: "Lab data.xlsx", module_name: "Week 1", url: "https://canvas.school.edu/courses/123/files/9" },
    ],
  });
});

Deno.test("a hidden Files page still leaves the modules, but no answer is ever read as none", async () => {
  const hidden = await unread({ files: null, items: [{ id: 5, type: "File", content_id: 9, title: "Lab data" }] });
  assertEquals([hidden.status, hidden.body.total], [200, 1]);
  assertEquals((await unread({ files: null, items: null })).status >= 400, true);
});

Deno.test("a course with no Canvas connection of its own never borrows another", async () => {
  const { status, canvas } = await unread({ connection: null });
  assertEquals([status, canvas], [404, []]);
});
