// How many calls a turn waits on, one after another, before the model starts,
// and that a turn refused at any check never reaches a paid call. Every host is faked.
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  authRoute, jsonResponse, loadHandler, postJson, rpcName, setBackend, TEST_USER_ID,
} from "../_shared/test-serve.ts";

Deno.env.set("ANTHROPIC_API_KEY", "synthetic-provider");
Deno.env.set("GEMINI_API_KEY", "synthetic-provider");
Deno.env.set("POLYA_TEACHING_MODEL", "claude-sonnet-5");
const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);

const COURSE = "00000000-0000-4000-8000-0000000000c1";
const CHAT = "00000000-0000-4000-8000-0000000000c2";
const CHECK = "00000000-0000-4000-8000-0000000000c3";
const photo = (n: number) => `${TEST_USER_ID}/chat/0000000${n}-aaaa-bbbb-cccc-dddddddddddd.jpg`;
const hit = {
  unit_id: "u1", source_id: "s1", unit_type: "procedure_step", content_role: "material", ordinal: 3, heading_path: "Lecture 5",
  page_start: 1, page_end: 1, t_start_ms: null, t_end_ms: null, procedure_id: "p1", step_number: 1, content: "Check the axes.", score: 0.9,
};
const PAID_HOSTS = ["api.anthropic.com", "generativelanguage.googleapis.com"];
const PER_CALL_MS = Number(Deno.env.get("FIRST_WORD_DELAY_MS") ?? 15);

const sse = (text: string) => new Response(
  [
    { type: "message_start", message: { usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ].map((item) => `event: ${item.type}\ndata: ${JSON.stringify(item)}\n\n`).join(""),
  { headers: { "Content-Type": "text/event-stream" } },
);

/** Each call takes PER_CALL_MS. A call's step is one more than the latest step finished when it started. */
function backend(overrides: Record<string, () => Response> = {}) {
  const calls: { name: string; step: number; at: number }[] = [];
  const started = performance.now();
  let finished = 0;
  setBackend(async (url, request) => {
    const table = url.pathname.replace("/rest/v1/", "");
    const name = PAID_HOSTS.includes(url.hostname) ? url.hostname : rpcName(url) ?? `${request.method} ${table}`;
    const step = finished + 1;
    calls.push({ name, step, at: Math.round(performance.now() - started) });
    await new Promise((resolve) => setTimeout(resolve, PER_CALL_MS));
    finished = Math.max(finished, step);
    const auth = authRoute(url, request);
    if (auth) return auth;
    if (overrides[name]) return overrides[name]();
    switch (name) {
      case "api.anthropic.com": return request.headers.get("accept")?.includes("event-stream") || (await request.text()).includes('"stream":true')
        ? sse("What do the axes show?")
        : jsonResponse({ content: [{ type: "text", text: "a scatterplot" }], stop_reason: "end_turn" });
      case "generativelanguage.googleapis.com": return jsonResponse({ embeddings: [{ values: [1, 0] }] });
      case "claim_rate_limit": return jsonResponse(true);
      case "polya_increment_usage": case "increment_usage_daily": return jsonResponse(1);
      case "claim_ai_budget": return jsonResponse("allow");
      case "polya_match_units": case "polya_search_units_fts": return jsonResponse([hit]);
      case "GET polya_courses": return jsonResponse([{ id: COURSE, name: "Data" }]);
      case "GET polya_course_policies": return jsonResponse([{ mode: "guided", instructor_note: null }]);
      case "GET polya_conversations": return jsonResponse([{ user_id: TEST_USER_ID, course_id: COURSE, exam_id: null }]);
      case "GET polya_mastery_checks":
        return jsonResponse([{ id: CHECK, user_id: TEST_USER_ID, course_id: COURSE, question: "What is slope?", status: "asked" }]);
      case "GET polya_messages": return jsonResponse([{ role: "user", content: "", meta: { images: [photo(9)] } }]);
      case "GET polya_content_units": return jsonResponse([]);
      case "POST polya_conversations": return jsonResponse({ id: CHAT });
      case "POST polya_messages": return jsonResponse({ id: "m1" });
    }
    if (url.pathname.startsWith("/storage/v1/object/sign/")) {
      const { paths } = await request.json() as { paths: string[] };
      return jsonResponse(paths.map((path) => ({ path, error: null, signedURL: `/x/${path}` })));
    }
    return jsonResponse(null);
  });
  return calls;
}

const send = (body: Record<string, unknown> = {}) =>
  handler(postJson("http://polya.test/functions/v1/polya-tutor", { course_id: COURSE, message: "How does it show the slope?", ...body }));

const TURNS = [
  { name: "a new chat", body: {}, steps: 8 },
  { name: "a reply in a saved chat", body: { conversation_id: CHAT, message: "Why?" }, steps: 9 },
  { name: "a check answered with a photo in a saved chat", steps: 11,
    body: { conversation_id: CHAT, images: [photo(1)], mastery: { phase: "answer", check_id: CHECK } } },
];

for (const { name, body, steps } of TURNS) {
  Deno.test(`${name} waits on ${steps} calls in a row before the model starts`, async () => {
    const calls = backend();
    const response = await send(body);
    const wire = await response.text();
    assertEquals(response.status, 200, wire);
    assert(wire.includes("event: done"));
    const model = calls.findLast((call) => call.name === "api.anthropic.com")!;
    if (Deno.env.get("FIRST_WORD_DELAY_MS")) console.log(`${name}: ${model.step - 1} in a row, ${model.at} ms`);
    assertEquals(model.step - 1, steps, JSON.stringify(calls));
  });
}

const empty = () => jsonResponse([]);
const REFUSALS: { why: string; status: number; answers: Record<string, () => Response>; body?: Record<string, unknown>; metered?: boolean }[] = [
  { why: "going too fast", status: 429, answers: { claim_rate_limit: () => jsonResponse(false) } },
  { why: "someone else's course", status: 404, answers: { "GET polya_courses": empty } },
  { why: "someone else's chat", status: 404, body: { conversation_id: CHAT }, answers: { "GET polya_conversations": empty } },
  { why: "a chat in another course", status: 403, body: { conversation_id: CHAT },
    answers: { "GET polya_conversations": () => jsonResponse([{ user_id: TEST_USER_ID, course_id: CHECK, exam_id: null }]) } },
  { why: "someone else's check", status: 404, body: { mastery: { phase: "answer", check_id: CHECK } }, answers: { "GET polya_mastery_checks": empty } },
  { why: "an ownership check that fails", status: 503, answers: { "GET polya_courses": () => jsonResponse({ message: "down" }, 500) } },
  { why: "a photo that's gone", status: 400, body: { images: [photo(1)] },
    answers: { "POST /storage/v1/object/sign/polya_documents": () => jsonResponse([{ path: photo(1), error: "gone", signedURL: null }]) } },
  { why: "the daily limit", status: 429, metered: true, answers: { polya_increment_usage: () => jsonResponse(999_999) } },
  { why: "a meter that fails", status: 503, metered: true, answers: { polya_increment_usage: () => jsonResponse({ message: "down" }, 500) } },
  { why: "the daily photo limit", status: 429, metered: true, body: { images: [photo(1)] }, answers: { increment_usage_daily: () => jsonResponse(999_999) } },
  { why: "the AI budget", status: 503, metered: true, answers: { claim_ai_budget: () => jsonResponse("deny") } },
];

for (const { why, status, answers, body, metered } of REFUSALS) {
  Deno.test(`a turn refused for ${why} pays for nothing and saves nothing`, async () => {
    const calls = backend(answers);
    const response = await send(body);
    await response.body?.cancel();
    assertEquals(response.status, status);
    const names = calls.map((call) => call.name);
    assertEquals(names.filter((name) => PAID_HOSTS.includes(name) || /^(POST|PATCH) polya_/.test(name)), []);
    if (!metered) assertEquals(names.filter((name) => /usage|budget/.test(name)), [], "a refused turn isn't counted");
  });
}

Deno.test("a course search that fails leaves no empty chat behind", async () => {
  const down = () => jsonResponse({ message: "down" }, 500);
  const calls = backend({ polya_match_units: down, polya_search_units_fts: down });
  const response = await send();
  await response.body?.cancel();
  assertEquals(response.status, 503);
  assertEquals(calls.filter((call) => call.name === "POST polya_conversations"), []);
});

for (const [mode, shown] of [["guided", false], ["practice", false], ["open", true], ["review", true]] as const) {
  Deno.test(`a file named as a key is ${shown ? "shown" : "never shown"} in ${mode} mode, even one tagged as ordinary material`, async () => {
    const calls = backend({
      "GET polya_course_policies": () => jsonResponse([{ mode, instructor_note: null }]),
      "GET polya_sources": () => jsonResponse([{ id: hit.source_id, title: "ps4_solutions.pdf", module_name: null, folder_path: null, content_role: "material" }]),
    });
    const wire = await (await send()).text();
    assert(wire.includes("event: done"), wire);
    assertEquals(wire.includes(hit.unit_id), shown);
    assert(calls.length > 0);
  });
}

Deno.test("an unread study mode is still treated as practice, so answer keys stay out of the search", async () => {
  backend({ "GET polya_course_policies": () => jsonResponse({ message: "down" }, 500) });
  const response = await send();
  assert((await response.text()).includes('"policy_mode":"practice"'));
});
