// polya-import `files_start`: a course the student names and fills with their
// own files. Exercised through the real handler against a fake backend.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/polya-import/
import { assertEquals } from "jsr:@std/assert@1";
import { authRoute, jsonResponse, loadHandler, rpcName, setBackend, TEST_USER_ID, TEST_USER_JWT } from "../_shared/test-serve.ts";

const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const REQUEST_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

function backend() {
  const writes: { row: Record<string, unknown>; conflict: string | null }[] = [];
  setBackend(async (url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (rpcName(url)) return jsonResponse(true);
    if (url.pathname === "/rest/v1/polya_courses" && request.method === "POST") {
      writes.push({ row: await request.json(), conflict: url.searchParams.get("on_conflict") });
      return jsonResponse({ id: "course-1" }, 201);
    }
    return null;
  });
  return writes;
}

const start = (body: Record<string, unknown>) => handler(new Request("http://polya.test/functions/v1/polya-import", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_USER_JWT}` },
  body: JSON.stringify({ action: "files_start", name: "Biology 1A", request_id: REQUEST_ID, ...body }),
}));

Deno.test("a named course is created for the signed-in student only", async () => {
  const writes = backend();
  const response = await start({ name: "  Biology\n 1A ", user_id: "someone-else", course_id: "other" });
  assertEquals(response.status, 200);
  assertEquals(await response.json(), { course_id: "course-1" });
  assertEquals(writes, [{
    row: { user_id: TEST_USER_ID, canvas_course_id: `files:${REQUEST_ID}`, name: "Biology 1A" },
    conflict: "user_id,canvas_course_id",
  }]);
});

Deno.test("retrying the same request targets the same course", async () => {
  const writes = backend();
  for (let i = 0; i < 2; i++) await (await start({})).body?.cancel();
  assertEquals(writes[0], writes[1]);
});

Deno.test("a missing name or request id writes nothing", async () => {
  for (const body of [{ name: "" }, { name: " \n " }, { name: 7 }, { request_id: undefined }, { request_id: "1234" }, { request_id: `${REQUEST_ID}/x` }]) {
    const writes = backend();
    const response = await start(body);
    assertEquals(response.status, 400, JSON.stringify(body));
    assertEquals((await response.json()).code, "bad_request");
    assertEquals(writes, []);
  }
});

Deno.test("a very long name is shortened without splitting a character", async () => {
  const writes = backend();
  await (await start({ name: "📚".repeat(200) })).body?.cancel();
  assertEquals(writes[0]!.row.name, "📚".repeat(120));
});

Deno.test("a failed save says so and can be tried again", async () => {
  setBackend((url, request) => authRoute(url, request) ??
    (rpcName(url) ? jsonResponse(true) : jsonResponse({ message: "database detail" }, 500)));
  const response = await start({});
  assertEquals(response.status, 500);
  assertEquals(await response.json(), { error: "We couldn't create your course. Try again.", code: "internal" });
});
