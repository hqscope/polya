// Answer keys in the web tutor, exam coach and study questions, each through its real handler, by
// the table in tests/helpers/answer-key-table.ts: the model's request has the key's text (or not),
// and nothing the browser gets or that is saved for it does unless the mode opens keys.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { ANSWER_KEYS, KEY_FILES, KEY_MODES, KEY_TEXT } from "../../tests/helpers/answer-key-table.ts";
import { KEY_CHECK_ONLY } from "./_shared/material-access.ts";
import { authRoute, jsonResponse, loadHandler, postJson, rpcName, setBackend } from "./_shared/test-serve.ts";

const load = (name: string) => loadHandler(new URL(`./${name}/index.ts`, import.meta.url).href);
const handlers = { tutor: await load("polya-tutor"), coach: await load("polya-coach"), study: await load("polya-study") };

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [COURSE, EXAM, TOPIC, CHAT, QUESTION, KEY_FILE] = [1, 2, 3, 4, 5, 6].map(id) as [string, string, string, string, string, string];
const PARTS = [{ kind: "numeric", prompt: "Slope?" }];

function reply(body: string): Response {
  if (!body.includes('"stream":true')) {
    const value = body.includes("answer_expr") && body.includes("explanation")
      ? { questions: [{ stem: "A line.", parts: [{ kind: "numeric", prompt: "Slope?", answer_expr: "2", options: [] }], explanation: "Rise over run [1]." }] }
      : { answers: [{ problem: "", parts: [{ answer_expr: "2", choices: [] }] }] };
    return jsonResponse({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(value) }], usage: { input_tokens: 1, output_tokens: 1 } });
  }
  return new Response([
    { type: "message_start", message: { usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "What do the axes show? [1]" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ].map((item) => `event: ${item.type}\ndata: ${JSON.stringify(item)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
}

function backend(mode: string, file: typeof KEY_FILES[number], markedAs?: string) {
  const model: string[] = [];
  const saved: string[] = [];
  const unit = {
    unit_id: "key-unit", source_id: KEY_FILE, unit_type: "chunk", content_role: file.content_role, ordinal: 3, heading_path: null, title: file.title,
    page_start: 1, page_end: 1, t_start_ms: null, t_end_ms: null, procedure_id: null, step_number: null, content: KEY_TEXT, score: 0.9,
  };
  const oldSources = [{ n: 1, unit_id: "key-unit", source_id: KEY_FILE, title: file.title, unit_type: "chunk", snippet: KEY_TEXT }];
  setBackend(async (url, request) => {
    const auth = authRoute(url, request);
    if (auth) return auth;
    const body = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
    if (url.hostname === "api.anthropic.com") {
      model.push(body);
      return reply(body);
    }
    if (url.hostname === "generativelanguage.googleapis.com") return jsonResponse({ embeddings: [{ values: [1, 0] }] });
    const rpc = rpcName(url);
    if (rpc === "claim_rate_limit") return jsonResponse(true);
    if (rpc === "claim_ai_budget") return jsonResponse("allow");
    if (rpc?.includes("units")) {
      return jsonResponse((JSON.parse(body).p_exclude_roles as string[]).includes(file.content_role) ? [] : [unit]);
    }
    if (rpc) return jsonResponse(1);
    const table = url.pathname.replace("/rest/v1/", "");
    if (request.method === "HEAD") return new Response(null, { headers: { "content-range": "*/0" } });
    if (request.method !== "GET") {
      saved.push(body);
      const row = body ? JSON.parse(body) : {};
      return jsonResponse({ ...(Array.isArray(row) ? row[0] : row), id: table === "polya_conversations" ? CHAT : QUESTION, status: "active", created_at: "2026-12-01T00:00:00Z" }, 201);
    }
    switch (table) {
      case "polya_courses": return jsonResponse([{ id: COURSE, name: "Data 100" }]);
      case "polya_course_policies": return jsonResponse([{ mode, instructor_note: null }]);
      case "polya_exams": return jsonResponse([{ id: EXAM, course_id: COURSE, title: "Midterm", exam_date: null, scope_note: null, examples_note: null, plan: null }]);
      case "polya_study_topics": return jsonResponse([{ id: TOPIC, position: 0, title: "Slope", summary: null, key_formulas: [], stage: null }]);
      case "polya_sources": return jsonResponse([{ id: KEY_FILE, status: "ready", origin: "upload_file", source_kind: "pdf", ...file }]);
      case "polya_practice_questions":
        return jsonResponse(url.searchParams.get("id")
          ? [{ id: QUESTION, exam_id: EXAM, topic_id: TOPIC, topic_ids: null, course_id: COURSE, stem: "A line.", parts: PARTS, sources: oldSources }]
          : []);
      case "polya_practice_keys":
        return jsonResponse([{ question_id: QUESTION, answers: [{ kind: "numeric", expr: "2", value: 2 }], explanation: "Rise over run [1]." }]);
      case "polya_mock_exams":
        return jsonResponse(url.searchParams.get("id")
          ? [{ id: id(9), exam_id: EXAM, course_id: COURSE, title: "Mock", minutes: 50, spec: {}, question_ids: [QUESTION], status: "submitted", report: { score: 0 } }]
          : []);
      case "polya_exam_sources":
        return jsonResponse(markedAs ? [{ kind: markedAs, source: { id: KEY_FILE, status: "ready", source_kind: "docx", ...file } }] : []);
      case "polya_content_units":
        return jsonResponse(markedAs && url.searchParams.has("source_id") ? [{ source_id: KEY_FILE, content: KEY_TEXT }] : []);
      default: return jsonResponse([]);
    }
  });
  return { model, saved };
}

const ROUTES = [
  { name: "tutor", handler: handlers.tutor, body: { course_id: COURSE, message: "How do I find the slope?" }, asksModel: true },
  { name: "coach", handler: handlers.coach, body: { exam_id: EXAM, message: "How do I find the slope?" }, asksModel: true },
  { name: "study questions", handler: handlers.study, body: { action: "generate_questions", exam_id: EXAM, topic_id: TOPIC }, asksModel: true },
  { name: "an answer to a question saved earlier", handler: handlers.study, asksModel: false,
    body: { action: "submit_attempt", question_id: QUESTION, responses: [{ kind: "numeric", answer: "2" }] } },
  { name: "a mock report", handler: handlers.study, body: { action: "submit_mock", mock_id: id(9), answers: [] }, asksModel: false },
];

for (const mode of KEY_MODES) {
  const expected = ANSWER_KEYS[mode];
  for (const { name, handler, body, asksModel } of ROUTES) {
    Deno.test(`${mode}: ${name}`, async () => {
      for (const file of KEY_FILES) {
        const { model, saved } = backend(mode, file);
        const response = await handler(postJson("http://polya.test/functions/v1/x", body));
        const wire = await response.text();
        assertEquals(response.status, 200, wire);
        if (asksModel) {
          assert(model.length > 0 && saved.length > 0);
          assertEquals(model[0]!.includes(KEY_TEXT), expected.read, "the assistant reads it");
          assertEquals(model[0]!.includes(JSON.stringify(KEY_CHECK_ONLY).slice(1, -1)), expected.note, "the note beside it");
        }
        assertEquals(wire.includes(KEY_TEXT), expected.open, "in what the browser gets");
        assertEquals(wire.includes("key-unit") || wire.includes(KEY_FILE), expected.open, "a way to open it");
        assertEquals(saved.some((row) => row.includes(KEY_TEXT)), asksModel && expected.open, "in what is saved");
        assertEquals(wire.includes("Answer key, closed in"), !expected.open && (expected.read || !asksModel), "named as closed");
      }
    });
  }
}


for (const action of ["generate_questions", "propose_topics"]) {
  Deno.test(`practice: ${action} leaves out a key marked as a past exam or formula sheet`, async () => {
    for (const kind of ["past_exam", "formula_sheet"]) {
      for (const file of [...KEY_FILES, { ...KEY_FILES[0]!, content_role: "material" }]) {
        const { model } = backend("practice", file, kind);
        const response = await handlers.study(postJson("http://polya.test/functions/v1/x", { action, exam_id: EXAM, topic_id: TOPIC }));
        await response.body?.cancel();
        assert(model.length > 0);
        assertEquals(model[0]!.includes(KEY_TEXT), !KEY_FILES.includes(file), `${kind} ${file.title} ${file.content_role}`);
      }
    }
  });
}
