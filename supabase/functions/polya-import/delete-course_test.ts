// Removing a course deletes its files: the stored course materials (photos
// included) and the photos the student attached to the course's tutor and
// coach messages, which live outside the database rows that cascade.
// Exercised through the real handler against a fake backend.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/polya-import/
import { assert, assertEquals } from "jsr:@std/assert@1";
import { authRoute, jsonResponse, loadHandler, rpcName, setBackend, TEST_USER_ID, TEST_USER_JWT } from "../_shared/test-serve.ts";

const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const URL_ = "http://polya.test/functions/v1/polya-import";
const COURSE_ID = "00000000-0000-4000-8000-0000000000c1";
const CONV_ID = "00000000-0000-4000-8000-0000000000f1";
const OWN_PHOTO = `${TEST_USER_ID}/chat/11111111-1111-4111-8111-111111111111.jpg`;
const OTHER_PHOTO = "00000000-0000-4000-8000-000000000002/chat/22222222-2222-4222-8222-222222222222.jpg";
const MATERIAL = `${TEST_USER_ID}/${COURSE_ID}/notes.jpg`;

Deno.test("removing a course deletes its materials and the student's own message photos", async () => {
  const removed: string[] = [];
  const log: string[] = [];
  setBackend(async (url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (rpcName(url)) return jsonResponse(true);
    const table = url.pathname.replace("/rest/v1/", "");
    log.push(`${request.method} ${table}`);
    if (url.pathname.startsWith("/storage/v1/object/")) {
      const body = (await request.json()) as { prefixes: string[] };
      removed.push(...body.prefixes);
      return jsonResponse([]);
    }
    if (request.method === "GET" && table === "polya_courses") return jsonResponse({ id: COURSE_ID });
    if (request.method === "GET" && table === "polya_sources") return jsonResponse([{ storage_path: MATERIAL }]);
    if (request.method === "GET" && table === "polya_conversations") return jsonResponse([{ id: CONV_ID }]);
    if (request.method === "GET" && table === "polya_messages") {
      return jsonResponse([{ meta: { images: [OWN_PHOTO, OTHER_PHOTO, "../escape.jpg"] } }, { meta: { kind: "open" } }]);
    }
    if (table === "polya_source_ocr_files") return jsonResponse([]);
    if (request.method === "DELETE" && table === "polya_courses") return new Response(null, { status: 204 });
    return null;
  });
  const response = await handler(
    new Request(URL_, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_USER_JWT}` },
      body: JSON.stringify({ action: "delete_course", course_id: COURSE_ID }),
    }),
  );
  assertEquals(response.status, 200, log.join(" | "));
  await response.body?.cancel();
  assert(removed.includes(MATERIAL), "the course's stored materials are removed");
  assert(removed.includes(OWN_PHOTO), "the photos on its messages are removed");
  assert(!removed.includes(OTHER_PHOTO), "never a path outside the student's own chat folder");
  assert(!removed.includes("../escape.jpg"));
  assert(log.includes("DELETE polya_courses"), "the course row itself goes last");
});
