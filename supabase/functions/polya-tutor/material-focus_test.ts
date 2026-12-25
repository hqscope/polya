// Real tutor handler with synthetic PostgREST and provider responses only.
import { assertEquals, assert } from "jsr:@std/assert@1";
import {
  authRoute, jsonResponse, loadHandler, rpcName, setBackend, TEST_USER_ID, TEST_USER_JWT,
} from "../_shared/test-serve.ts";

Deno.env.set("ANTHROPIC_API_KEY", "synthetic-provider");
Deno.env.set("POLYA_TEACHING_MODEL", "claude-sonnet-5");
const handler = await loadHandler(new URL("./index.ts", import.meta.url).href);
const course = "00000000-0000-4000-8000-0000000000c1";
const source = "00000000-0000-4000-8000-0000000000a1";
const unit = "00000000-0000-4000-8000-0000000000b1";
const focus = { source_id: source, unit_id: unit };

function turn(material: unknown) {
  return handler(new Request("http://polya.test/functions/v1/polya-tutor", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TEST_USER_JWT}` },
    body: JSON.stringify({ course_id: course, message: "How does a scatterplot show the slope?", material }),
  }));
}

type TurnCapture = { prompts: string[]; rows: Record<string, unknown>[] };
function fixture(opts: { key?: boolean; mode?: string; noUnit?: boolean; failPolicy?: boolean; hidden?: boolean; capture?: TurnCapture } = {}) {
  const calls: URL[] = [];
  setBackend(async (url, req) => {
    const auth = authRoute(url, req);
    if (auth) return auth;
    calls.push(url);
    switch (rpcName(url)) {
      case "claim_rate_limit": return jsonResponse(true);
      case "polya_increment_usage": return jsonResponse(opts.capture ? 1 : 999_999);
      case "claim_ai_budget": return jsonResponse("allow");
    }
    if (opts.capture && url.hostname === "api.anthropic.com") {
      opts.capture.prompts.push(await req.text());
      const frames = [
        { type: "message_start", message: { usage: { input_tokens: 120, output_tokens: 1 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "What do the axes represent? [1]" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 12 } },
        { type: "message_stop" },
      ];
      return new Response(frames.map((item) => `event: ${item.type}\ndata: ${JSON.stringify(item)}\n\n`).join(""),
        { headers: { "Content-Type": "text/event-stream" } });
    }
    const role = opts.key ? "solution_key" : "material";
    switch (url.pathname) {
      case "/rest/v1/polya_courses": return jsonResponse([{ id: course, name: "Data" }]);
      case "/rest/v1/polya_course_policies": return opts.failPolicy ? jsonResponse({ message: "test" }, 400) :
        jsonResponse([{ mode: opts.mode ?? "guided", instructor_note: null }]);
      case "/rest/v1/polya_sources": return jsonResponse(opts.hidden ? [] : [{
        id: source, status: "ready", module_name: null, folder_path: null, content_role: role,
        title: opts.key ? "Test solutions" : "Lecture 05",
      }]);
      case "/rest/v1/polya_content_units": return jsonResponse(opts.noUnit ? [] : [{
        source_id: source, ordinal: 4, unit_id: unit, unit_type: "chunk",
        content_role: role, content: "Check the axes before judging the slope.",
      }]);
      case "/rest/v1/polya_conversations": return jsonResponse({ id: "00000000-0000-4000-8000-0000000000c2" });
      case "/rest/v1/polya_messages": {
        if (!opts.capture || req.method !== "POST") return null;
        opts.capture.rows.push(await req.json());
        return jsonResponse({ id: "00000000-0000-4000-8000-0000000000d1" });
      }
      case "/rest/v1/polya_events": return jsonResponse(null);
      default: return null;
    }
  });
  return calls;
}

Deno.test("material focus rejects injected content and malformed IDs before the usage meter", async () => {
  for (const invalid of [{ ...focus, text: "invented" }, { source_id: [] }, { ...focus, unit_id: "../file" }, null]) {
    const calls = fixture();
    const res = await turn(invalid);
    assertEquals(res.status, 400);
    assertEquals((await res.json()).code, "material_unavailable");
    assertEquals(calls, []);
  }
});

Deno.test("missing, restricted and unrelated passages cannot fall back to general course retrieval", async () => {
  for (const opts of [{ key: true }, { key: true, mode: "practice" }, { noUnit: true }, { hidden: true }]) {
    const calls = fixture(opts);
    const res = await turn(focus);
    assertEquals(res.status, 404);
    assertEquals((await res.json()).code, "material_unavailable");
    assert(!calls.some((url) => rpcName(url) === "polya_increment_usage"));
    assert(!calls.some((url) => rpcName(url) === "polya_match_units"));
    if (!opts.noUnit) assert(!calls.some((url) => url.pathname.endsWith("polya_content_units")));
  }
  const calls = fixture({ failPolicy: true });
  const res = await turn(focus);
  assertEquals(res.status, 503);
  await res.body?.cancel();
  assert(!calls.some((url) => url.pathname.endsWith("polya_sources")));
});

Deno.test("selected passages are read under the current account, course, source and mode before usage", async () => {
  for (const opts of [{ mode: "guided", key: false }, { mode: "review", key: true }]) {
    const calls = fixture(opts);
    const res = await turn(focus);
    assertEquals(res.status, 429);
    await res.body?.cancel();
    const units = calls.filter((url) => url.pathname.endsWith("polya_content_units"));
    assertEquals(units.length, 3);
    assertEquals(units[0].searchParams.get("id"), "eq." + unit);
    for (const url of units) {
      assertEquals(url.searchParams.get("user_id"), "eq." + TEST_USER_ID);
      assertEquals(url.searchParams.get("course_id"), "eq." + course);
      assertEquals(url.searchParams.get("source_id"), "eq." + source);
      assertEquals(url.searchParams.get("content_role")?.includes("solution_key"), opts.key);
      assert(url.searchParams.getAll("ordinal").includes("lt.1000000"), "a new version still taking its place stays out");
    }
    assertEquals(rpcName(calls.at(-1)!), "polya_increment_usage");
  }
});

Deno.test("selected material survives evidence framing, citation streaming and return to a saved thread", async () => {
  const capture: TurnCapture = { prompts: [], rows: [] };
  const calls = fixture({ capture });
  const result = await turn(focus);
  assertEquals(result.status, 200);
  const wire = await result.text();
  assert(wire.includes("event: sources"));
  assert(wire.includes("event: done"));
  assert(!wire.includes("event: error"));
  assert(wire.includes('"conversation_id":"00000000-0000-4000-8000-0000000000c2"'));
  assert(wire.includes('"message_id":"00000000-0000-4000-8000-0000000000d1"'));
  assertEquals(capture.prompts.length, 1);
  assert(capture.prompts[0].includes("Check the axes before judging the slope."));
  assert(!calls.some((url) => rpcName(url) === "polya_match_units"));
  assertEquals(capture.rows.map((r) => r.role), ["user", "assistant"]);
  assertEquals(capture.rows[1].content, "What do the axes represent? [1]");
  const items = capture.rows[1].sources;
  assert(Array.isArray(items));
  assertEquals(items.map((row) => [row.n, row.source_id, row.unit_id, row.title]), [[1, source, unit, "Lecture 05"]]);
});
