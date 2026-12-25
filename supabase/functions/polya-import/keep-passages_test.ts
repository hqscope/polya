// "Check for updates" re-reads every source. A read that merely came back
// empty (locked, missing, not a page) must keep the passages already saved;
// only a page that is there, open and blank clears them. Real handler, fake
// backend.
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
const SITE = "https://school.edu/notes";

interface Case {
  name: string;
  origin: string;
  reply: () => Response;
  canvasId?: string;
  saved?: number;
}

async function refresh({ origin, reply, canvasId = "7", saved = 5 }: Case) {
  const deleted: string[] = [];
  const updates: Record<string, unknown>[] = [];
  setBackend(async (url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    const name = rpcName(url);
    if (name === "claim_rate_limit") return jsonResponse(true);
    if (name === "polya_claim_import_work") {
      return jsonResponse([{
        id: "00000000-0000-4000-8000-0000000000e1",
        user_id: TEST_USER_ID,
        course_id: COURSE_ID,
        origin,
        source_kind: "html",
        canvas_id: canvasId,
        title: "Week 1",
        canvas_url: null,
        storage_path: null,
        chunks_embedded: saved,
        attempts: 0,
        status: "queued",
        needs_refresh: true,
        content_sha256: "old",
      }]);
    }
    if (url.pathname.startsWith("/api/v1/") || url.hostname === "school.edu") return reply();
    const table = url.pathname.replace("/rest/v1/", "");
    if (request.method === "DELETE") deleted.push(table);
    if (request.method === "PATCH" && table === "polya_sources") updates.push(await request.json());
    if (request.method !== "GET") return jsonResponse(table.includes("audit") ? [{ id: 1 }] : []);
    if (table === "polya_courses") return jsonResponse([{ id: COURSE_ID, connection_id: null, canvas_course_id: "9" }]);
    if (table === "canvas_connections") {
      return jsonResponse([{
        id: "00000000-0000-4000-8000-0000000000d1",
        base_url: "https://canvas.school.edu",
        status: "active",
        access_token_ciphertext: CIPHERTEXT,
      }]);
    }
    return jsonResponse([]);
  });
  const response = await handler(
    postJson("http://polya.test/functions/v1/polya-import", { action: "process", course_id: COURSE_ID }),
  );
  assertEquals(response.status, 200);
  await response.body?.cancel();
  return { deleted, update: updates.find((u) => "status" in u) };
}

const web = (body: string, type: string) => () => new Response(body, { headers: { "content-type": type } });
const page = (fields: Record<string, unknown>) => () => jsonResponse({ url: "7", title: "Week 1", ...fields });
const assignment = (fields: Record<string, unknown>) => () => jsonResponse([{ id: 7, name: "HW1", ...fields }]);

const KEPT: Case[] = [
  { name: "a locked page with no body", origin: "canvas_page", reply: page({ locked_for_user: true }) },
  { name: "a locked page with a blank body", origin: "canvas_page", reply: page({ body: "", locked_for_user: true }) },
  { name: "a page with a null body", origin: "canvas_page", reply: page({ body: null }) },
  { name: "a page that is now only an image", origin: "canvas_page", reply: page({ body: '<p><img src="/x.png"></p>' }) },
  { name: "a locked assignment", origin: "canvas_assignment", reply: assignment({ description: null, locked_for_user: true }) },
  { name: "an assignment with a null description", origin: "canvas_assignment", reply: assignment({ description: null }) },
  { name: "an assignment missing from the list", origin: "canvas_assignment", reply: () => jsonResponse([]) },
  { name: "a syllabus left out of the reply", origin: "canvas_syllabus", reply: () => jsonResponse({ id: 9 }) },
  { name: "a site address that isn't a page", origin: "site_page", canvasId: SITE, reply: web("%PDF-1.7", "application/pdf") },
  { name: "a site page with no readable text", origin: "site_page", canvasId: SITE, reply: web("<main></main>", "text/html") },
  { name: "a notebook that doesn't parse", origin: "site_page", canvasId: `${SITE}.ipynb`, reply: web("{", "text/plain") },
];
for (const c of KEPT) {
  Deno.test(`${c.name} keeps the saved passages`, async () => {
    const { deleted, update } = await refresh(c);
    assertEquals(deleted, []);
    assertEquals(update, { status: "ready", needs_refresh: false });
  });
}

Deno.test("a locked page with nothing saved is skipped", async () => {
  const { deleted, update } = await refresh({ ...KEPT[0]!, saved: 0 });
  assertEquals(deleted, []);
  assertEquals(update, { status: "skipped", needs_refresh: false });
});

for (const [origin, reply] of [
  ["canvas_page", page({ body: "<p>&nbsp;</p>", locked_for_user: false })],
  ["canvas_assignment", assignment({ description: "" })],
  ["canvas_syllabus", () => jsonResponse({ id: 9, syllabus_body: "" })],
] as const) {
  Deno.test(`${origin}: open and really blank clears the saved passages`, async () => {
    const { deleted, update } = await refresh({ name: "", origin, reply });
    assertEquals(deleted, ["polya_content_units", "polya_procedures"]);
    assertEquals(update, { status: "skipped", needs_refresh: false, chunks_embedded: 0 });
  });
}
