import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildGeminiRequest,
  GeminiTurnAccumulator,
  toGeminiContents,
  type GeminiContent,
  type TeachingMessage,
} from "../supabase/functions/_shared/gemini-stream.ts";
import {
  createTeachingClient,
  shouldFallBack,
  type CallOutcome,
  type FetchLike,
  type StreamOut,
  type TeachingSetup,
} from "../supabase/functions/_shared/teaching-client.ts";
import { modelChain, providerFor, teachingConfig } from "../supabase/functions/_shared/teaching-model.ts";
import { readSsePayloads } from "../supabase/functions/_shared/sse-read.ts";
import { COACH_TOOLS } from "../supabase/functions/_shared/coach-tools.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/gemini/${name}`, import.meta.url), "utf8");

function sseResponse(text: string, status = 200): Response {
  return new Response(new Blob([text]).stream(), { status, headers: { "content-type": "text/event-stream" } });
}

/** A fetch that answers each call with the next canned response and records what was sent. */
function fakeFetch(responses: Array<() => Response>) {
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const fetch: FetchLike = async (url, init) => {
    sent.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    const next = responses.shift();
    if (!next) throw new Error("no more canned responses");
    return next();
  };
  return { fetch, sent };
}

function setup(model: string, fetch: FetchLike, extra: Partial<TeachingSetup> = {}): TeachingSetup {
  return {
    model,
    system: [
      { type: "text", text: "You are Polya.", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Evidence rules." },
    ],
    messages: [{ role: "user", content: "Why does the chain need oxygen?" }],
    maxTokens: 2048,
    anthropic: { apiKey: "test-key" },
    geminiKey: "test-gemini-key",
    fetch,
    ...extra,
  };
}

async function run(client: ReturnType<typeof createTeachingClient>, options = {}) {
  const outs: StreamOut[] = [];
  const outcome = await client.call(options, (out) => outs.push(out));
  return { outcome, text: outs.map((o) => o.text ?? "").join(""), outs };
}

const okOutcome = (patch: Partial<Extract<CallOutcome, { ok: true }>> = {}): CallOutcome => ({
  ok: true,
  stopReason: "end_turn",
  blocked: null,
  usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  toolUses: [],
  error: null,
  wroteText: true,
  ...patch,
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

test("teaching config: Claude and no visuals unless the flags say otherwise", () => {
  const none = teachingConfig(() => undefined);
  assert.deepEqual(none, { model: "claude-sonnet-5", visuals: false, visualsHtml: false, unknownModel: null });

  const on = teachingConfig((name) => ({ POLYA_TEACHING_MODEL: "gemini-4-neon", POLYA_VISUALS: "on", POLYA_VISUALS_HTML: "true" })[name]);
  assert.deepEqual(on, { model: "gemini-4-neon", visuals: true, visualsHtml: true, unknownModel: null });

  const htmlAlone = teachingConfig((name) => ({ POLYA_VISUALS_HTML: "on" })[name]);
  assert.equal(htmlAlone.visualsHtml, false, "html needs visuals on as well");

  const typo = teachingConfig((name) => ({ POLYA_TEACHING_MODEL: "gemini-4" })[name]);
  assert.equal(typo.model, "claude-sonnet-5");
  assert.equal(typo.unknownModel, "gemini-4");
});

test("model chain falls back to Claude Sonnet 5, and providers are charged correctly", () => {
  assert.deepEqual(modelChain("gemini-4-neon"), ["gemini-4-neon", "claude-sonnet-5"]);
  assert.deepEqual(modelChain("claude-sonnet-5"), ["claude-sonnet-5"]);
  assert.equal(providerFor("gemini-4-neon"), "gemini");
  assert.equal(providerFor("claude-sonnet-5"), "anthropic");
});

// ---------------------------------------------------------------------------
// Gemini request builder
// ---------------------------------------------------------------------------

test("gemini contents: roles mapped, same-role turns merged, photos as image parts, empties dropped", () => {
  const messages: TeachingMessage[] = [
    { role: "user", content: "first" },
    { role: "user", content: [{ type: "text", text: "second" }] },
    { role: "assistant", content: "" },
    { role: "assistant", content: "answer" },
    {
      role: "user",
      content: [
        { type: "image", source: { type: "url", url: "https://example.test/p.jpg" } },
        { type: "text", text: "what is this", cache_control: { type: "ephemeral" } },
      ],
    },
  ];
  const contents = toGeminiContents(messages);
  assert.deepEqual(contents.map((c) => c.role), ["user", "model", "user"]);
  assert.deepEqual(contents[0]?.parts, [{ text: "first" }, { text: "second" }]);
  assert.deepEqual(contents[2]?.parts, [
    { fileData: { mimeType: "image/jpeg", fileUri: "https://example.test/p.jpg" } },
    { text: "what is this" },
  ]);
});

test("gemini request: stable system prefix, tools as function declarations, tools off means NONE", () => {
  const request = buildGeminiRequest({
    system: [{ type: "text", text: "A" }, { type: "text", text: "" }, { type: "text", text: "B" }],
    contents: [{ role: "user", parts: [{ text: "hi" }] }],
    tools: [{ functionDeclarations: [{ name: "search_course", description: "d", parametersJsonSchema: { type: "object" } }] }],
    toolsOff: true,
    maxOutputTokens: 8000,
    thinking: "medium",
  });
  assert.deepEqual(request.systemInstruction, { parts: [{ text: "A" }, { text: "B" }] });
  assert.deepEqual(request.toolConfig, { functionCallingConfig: { mode: "NONE" } });
  assert.deepEqual(request.generationConfig, { maxOutputTokens: 8000, thinkingConfig: { thinkingLevel: "medium" } });
});

// ---------------------------------------------------------------------------
// Gemini stream parser (recorded fixtures)
// ---------------------------------------------------------------------------

test("gemini stream: text with a citation, thinking billed as output", async () => {
  const accumulator = new GeminiTurnAccumulator();
  let text = "";
  for await (const chunk of readSsePayloads(sseResponse(fixture("neon-text.sse")).body!)) {
    text += accumulator.onChunk(chunk).text ?? "";
  }
  const result = accumulator.result();
  assert.match(text, /^The electron transport chain needs oxygen/);
  assert.match(text, /\[1\]/);
  assert.equal(result.stopReason, "end_turn");
  assert.equal(result.blocked, null);
  assert.equal(result.error, null);
  assert.equal(result.usage.input_tokens, 89);
  assert.equal(result.usage.output_tokens, 41 + 316);
});

test("gemini stream: a safety block is reported as blocked, with no text", () => {
  const accumulator = new GeminiTurnAccumulator();
  accumulator.onChunk({ candidates: [{ content: { role: "model", parts: [] }, finishReason: "SAFETY" }] });
  const result = accumulator.result();
  assert.equal(result.blocked, "SAFETY");
  assert.equal(result.stopReason, "refusal");

  const prompt = new GeminiTurnAccumulator();
  prompt.onChunk({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } });
  assert.equal(prompt.result().blocked, "PROHIBITED_CONTENT");
});

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

test("gemini client: request shape, key header, thinking level matches Claude's default effort", async () => {
  const { fetch, sent } = fakeFetch([() => sseResponse(fixture("neon-text.sse"))]);
  const client = createTeachingClient(setup("gemini-4-neon", fetch));
  const { outcome, text } = await run(client);
  assert.ok(outcome.ok);
  assert.ok(outcome.wroteText);
  assert.match(text, /\[1\]/);
  const call = sent[0]!;
  assert.match(call.url, /models\/gemini-4-neon:streamGenerateContent\?alt=sse$/);
  assert.equal(call.headers["x-goog-api-key"], "test-gemini-key");
  assert.deepEqual(call.body.systemInstruction, { parts: [{ text: "You are Polya." }, { text: "Evidence rules." }] });
  assert.deepEqual(call.body.generationConfig, { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: "high" } });
  assert.equal(call.body.tools, undefined);
});

test("gemini client: a coach tool round trip replays the model turn with its signature", async () => {
  const { fetch, sent } = fakeFetch([
    () => sseResponse(fixture("neon-tool-call.sse")),
    () => sseResponse(fixture("neon-after-tool.sse")),
  ]);
  const client = createTeachingClient(
    setup("gemini-4-neon", fetch, { tools: COACH_TOOLS, effort: "medium", lastCallNote: "Reply in text now." }),
  );
  const first = await run(client);
  assert.ok(first.outcome.ok);
  assert.equal(first.outcome.stopReason, "tool_use");
  assert.deepEqual(first.outs.map((o) => o.toolStarted).filter(Boolean), ["search_course"]);
  const use = first.outcome.toolUses[0]!;
  assert.equal(use.name, "search_course");
  assert.deepEqual(use.input, { query: "binomial distribution" });

  const declared = (sent[0]!.body.tools as { functionDeclarations: { name: string }[] }[])[0]!.functionDeclarations;
  assert.deepEqual(declared.map((d) => d.name), COACH_TOOLS.map((t) => t.name));
  assert.deepEqual(sent[0]!.body.toolConfig, { functionCallingConfig: { mode: "AUTO" } });

  client.appendToolRound([{ id: use.id, name: use.name, content: "[1] Binomial(n, p) counts successes.", isError: false }]);
  const second = await run(client, { last: true, toolsOff: true });
  assert.ok(second.outcome.ok);
  assert.match(second.text, /binomial distribution/i);

  const contents = sent[1]!.body.contents as GeminiContent[];
  const replayed = contents[contents.length - 2]!;
  const recorded = JSON.parse(fixture("neon-tool-call.sse").split("\n")[0]!.slice(6)) as {
    candidates: { content: { parts: Record<string, unknown>[] } }[];
  };
  assert.equal(replayed.role, "model");
  assert.deepEqual(replayed.parts[0], recorded.candidates[0]!.content.parts[0], "function call and signature replayed unchanged");
  const results = contents[contents.length - 1]!;
  assert.equal(results.role, "user");
  assert.deepEqual(results.parts[0], {
    functionResponse: { id: use.id, name: "search_course", response: { content: "[1] Binomial(n, p) counts successes." } },
  });
  assert.deepEqual(results.parts[1], { text: "Reply in text now." }, "last-call note follows the tool results");
  assert.deepEqual(sent[1]!.body.toolConfig, { functionCallingConfig: { mode: "NONE" } });
  assert.deepEqual(sent[1]!.body.generationConfig, { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: "medium" } });
});

const ANTHROPIC_TEXT = [
  { type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Oxygen accepts electrons [1]." } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } },
  { type: "message_stop" },
]
  .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  .join("");

test("claude client: no effort set sends the tutor's request unchanged (no output_config)", async () => {
  const { fetch, sent } = fakeFetch([() => sseResponse(ANTHROPIC_TEXT), () => sseResponse(ANTHROPIC_TEXT)]);
  const tutor = await run(createTeachingClient(setup("claude-sonnet-5", fetch)));
  assert.ok(tutor.outcome.ok);
  assert.equal(tutor.text, "Oxygen accepts electrons [1].");
  assert.equal(sent[0]!.url, "https://api.anthropic.com/v1/messages");
  assert.equal(sent[0]!.headers["x-api-key"], "test-key");
  assert.equal("output_config" in sent[0]!.body, false);
  assert.deepEqual((sent[0]!.body.system as { cache_control?: unknown }[])[0]!.cache_control, { type: "ephemeral" });

  await run(createTeachingClient(setup("claude-sonnet-5", fetch, { effort: "medium" })));
  assert.deepEqual(sent[1]!.body.output_config, { effort: "medium" });
});

// ---------------------------------------------------------------------------
// Fallback
// ---------------------------------------------------------------------------

test("fallback: only before the student sees anything, and only on failure or a block", () => {
  assert.equal(shouldFallBack("threw", false, true), true);
  assert.equal(shouldFallBack({ ok: false, status: 503, detail: "" }, false, true), true);
  assert.equal(shouldFallBack(okOutcome({ blocked: "SAFETY", wroteText: false }), false, true), true);
  assert.equal(shouldFallBack(okOutcome({ error: "MALFORMED_FUNCTION_CALL", wroteText: false }), false, true), true);
  assert.equal(shouldFallBack(okOutcome(), false, true), false, "a good answer stays");
  assert.equal(
    shouldFallBack(okOutcome({ stopReason: "max_tokens", wroteText: false }), false, true),
    true,
    "a reply that spent its whole budget thinking",
  );
  assert.equal(
    shouldFallBack(okOutcome({ stopReason: "tool_use", wroteText: false, toolUses: [{ id: "t", name: "search_course", input: {}, raw: "{}" }] }), false, true),
    false,
    "a tool call is a usable reply",
  );
  assert.equal(shouldFallBack({ ok: false, status: 503, detail: "" }, true, true), false, "text already shown");
  assert.equal(shouldFallBack({ ok: false, status: 503, detail: "" }, false, false), false, "no model left");
});

test("fallback: a Neon HTTP error before any text retries on Claude, which answers", async () => {
  const { fetch, sent } = fakeFetch([() => new Response("overloaded", { status: 503 }), () => sseResponse(ANTHROPIC_TEXT)]);
  let answeredBy: string | null = null;
  let text = "";
  const chain = modelChain("gemini-4-neon");
  for (let i = 0; i < chain.length; i++) {
    const client = createTeachingClient(setup(chain[i]!, fetch));
    const { outcome, text: written } = await run(client);
    if (shouldFallBack(outcome, written.length > 0, i + 1 < chain.length)) continue;
    answeredBy = client.model;
    text = written;
    break;
  }
  assert.equal(answeredBy, "claude-sonnet-5");
  assert.equal(text, "Oxygen accepts electrons [1].");
  assert.equal(sent.length, 2);
  assert.match(sent[0]!.url, /gemini-4-neon/);
});

test("fallback: a safety-blocked Neon reply retries on Claude", async () => {
  const blocked = `data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [] }, finishReason: "SAFETY" }] })}\n\n`;
  const { fetch } = fakeFetch([() => sseResponse(blocked)]);
  const { outcome, text } = await run(createTeachingClient(setup("gemini-4-neon", fetch)));
  assert.ok(outcome.ok);
  assert.equal(outcome.blocked, "SAFETY");
  assert.equal(text, "");
  assert.equal(shouldFallBack(outcome, false, true), true);
});
