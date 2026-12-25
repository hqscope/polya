// polya-import `process` reads a course with that course's own Canvas
// connection, never another school's. Real handler, fake backend.
//
// Run: deno test --allow-env --allow-read --no-check supabase/functions/polya-import/
import { assertEquals } from "jsr:@std/assert@1";
import { authRoute, jsonResponse, loadHandler, postJson, rpcName, setBackend } from "../_shared/test-serve.ts";

const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const COURSE_ID = "00000000-0000-4000-8000-0000000000c1";
const CONNECTION_ID = "00000000-0000-4000-8000-0000000000d1";

async function run(course: () => Response): Promise<{ status: number; lookups: (string | null)[]; claimed: boolean }> {
  const lookups: (string | null)[] = [];
  let claimed = false;
  setBackend((url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    const name = rpcName(url);
    if (name === "claim_rate_limit") return jsonResponse(true);
    if (name) {
      claimed = true;
      return jsonResponse([]);
    }
    if (url.pathname === "/rest/v1/polya_courses") {
      return url.searchParams.get("select") === "connection_id" ? course() : jsonResponse([{ id: COURSE_ID }]);
    }
    if (url.pathname === "/rest/v1/canvas_connections") {
      lookups.push(url.searchParams.get("id"));
      return jsonResponse([]);
    }
    return jsonResponse([]);
  });
  const response = await handler(
    postJson("http://polya.test/functions/v1/polya-import", { action: "process", course_id: COURSE_ID }),
  );
  await response.body?.cancel();
  return { status: response.status, lookups, claimed };
}

Deno.test("the course's own connection is the one looked up", async () => {
  const out = await run(() => jsonResponse([{ connection_id: CONNECTION_ID }]));
  assertEquals(out.status, 200);
  assertEquals(out.lookups, [`eq.${CONNECTION_ID}`]);
});

Deno.test("when the course can't be read, no connection is guessed and nothing is claimed", async () => {
  const out = await run(() => jsonResponse({ message: "boom" }, 500));
  assertEquals(out, { status: 500, lookups: [], claimed: false });
});
