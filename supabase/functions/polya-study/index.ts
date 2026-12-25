// polya-study — exam prep inside a course.
//
// Actions (POST, signed-in student):
//   propose_topics     suggest an exam's topic map from its scope note, formula
//                      sheet, past exams, syllabus and file list (one Claude call)
//   generate_questions write practice questions for one topic, then keep only
//                      those whose key is checked by fixed rules AND matched by
//                      an independent solve that never saw it (two Claude
//                      calls). With `stream: true` each question is checked on
//                      its own and sent as soon as it passes (up to three calls)
//   submit_attempt     grade an answer with fixed rules (written parts against
//                      their rubric, one Claude call), record it, and return
//                      the key and the worked explanation
//   flag_question      the student reports a bad question; it stops being served
//   build_mock         fill a mock exam with checked questions, writing one more
//                      checked batch per call when the bank runs short (the
//                      browser calls this until the mock is ready)
//   start_mock         start the clock (the server stamps start and due times)
//   submit_mock        grade a handed-in mock (blanks count as wrong) and store
//                      its report
//   toggle_plan_item   tick or untick one task in the exam's study plan
//
// Exams, which files are the formula sheet / past exams, and topic edits are
// plain RLS writes from the browser (polya_study migration); only work that
// needs the service role or a model call happens here.
//
// Flow: POST only -> body cap -> auth -> hourly window (fails closed) ->
// ownership of every client-supplied id -> daily cap and AI budget before
// each model call (both fail closed).
//
// Polya on iMessage (imessage/) also practices with a linked student by text.
// It has no student session, so it names the student in x-polya-user-id and
// authenticates with the project's service-role key, which GoTrue checks (an
// admin lookup of that student, which only a service-role key may make). Only
// generate_questions and submit_attempt are open to it, and every window, cap,
// budget and ownership check applies to that student exactly as in the browser.
import { corsHeaders, json } from "../_shared/cors.ts";
import { createUserClient, HttpError, requireAuthUser } from "../_shared/auth-user.ts";
import { bearerToken } from "../_shared/service-role.ts";
import { service } from "../_shared/service.ts";
import { downloadFromStorage } from "../_shared/ingest.ts";
import { retrieve } from "../_shared/retrieval.ts";
import { isRecordId } from "../_shared/material-focus.ts";
import { buildSources, evidenceBlock, studentSources, type EvidenceSource, type PolicyMode } from "../_shared/prompts.ts";
import { trackServer } from "../_shared/events.ts";
import { claimRateLimit, rateLimitedResponse, withinDailyCap } from "../_shared/rate-limit.ts";
import {
  HOUR_SECONDS,
  STUDY_HOURLY_BUCKET,
  STUDY_HOURLY_LIMIT,
  STUDY_MAX_BODY_BYTES,
  STUDY_GRADE_DAILY_BUCKET,
  STUDY_GRADE_DAILY_LIMIT,
  STUDY_MOCK_WRITE_DAILY_BUCKET,
  STUDY_MOCK_WRITE_DAILY_LIMIT,
  STUDY_TOPICS_DAILY_BUCKET,
  STUDY_TOPICS_DAILY_LIMIT,
  STUDY_WRITE_DAILY_BUCKET,
  STUDY_WRITE_DAILY_LIMIT,
} from "../_shared/polya-rate-limits.ts";
import { aiBusyResponse, claimAiBudget, estimateEmbeddingUnits, estimateModelUnits } from "../_shared/ai-budget.ts";
import { readJsonCapped } from "../_shared/read-json-capped.ts";
import { JsonItems } from "../_shared/json-items.ts";
import { bytesToBase64, callClaudeJson, type ClaudeJsonResult, type Effort } from "../_shared/claude-json.ts";
import {
  checkAgreement,
  CHECKER_SCHEMA,
  parseCheckerOutput,
  parseResponses,
  parseTopicsOutput,
  parseWriterOutput,
  prepareQuestion,
  type PreparedQuestion,
  questionForChecker,
  QUESTIONS_PER_CALL,
  type WriterQuestion,
  TOPICS_SCHEMA,
  WRITER_SCHEMA,
  WRITER_SCHEMA_FR,
  type PublicPart,
} from "../_shared/study-questions.ts";
import {
  CHECKER_SYSTEM,
  checkerUserText,
  type ExamContext,
  type Excerpt,
  TOPICS_SYSTEM,
  topicsUserText,
  GRADER_SYSTEM,
  type GraderItem,
  graderUserText,
  WRITER_SYSTEM,
  WRITER_SYSTEM_FR,
  writerUserText,
} from "../_shared/study-prompts.ts";
import {
  GRADER_SCHEMA,
  gradeAttempt,
  gradePart,
  isBlankResponse,
  parseGraderOutput,
  type PartKey,
  type PartResponse,
  type PartResult,
  type WrittenGrade,
} from "../_shared/study-grade.ts";
import {
  biggestDeficit,
  buildMockReport,
  MOCK_MIN_QUESTIONS,
  pickMockQuestions,
  validateMockSpec,
  type BankQuestion,
} from "../_shared/study-mock.ts";
import { changePlan } from "../_shared/plan-store.ts";
import { closeKeySources } from "../_shared/closed-sources.ts";
import { excludedRolesFor, normalizeMode } from "../_shared/study-rules.ts";
import { keyIsWithheld, type KeySignals } from "../_shared/material-access.ts";
import { STAGED } from "../_shared/staged-passages.ts";

// The tutor's model. It has a row in ai-budget.ts MODEL_PRICES, so budget
// estimates are exact without touching that shared file.
const STUDY_MODEL = "claude-sonnet-5";
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

// Calls are synchronous inside one request, so their timeouts must add up to
// well under the edge function's 150 s.
const TOPICS_CALL = { maxTokens: 6_000, effort: "medium" as Effort, timeoutMs: 100_000 };
const WRITER_CALL = { maxTokens: 12_000, effort: "high" as Effort, timeoutMs: 85_000 };
const CHECKER_CALL = { maxTokens: 6_000, effort: "medium" as Effort, timeoutMs: 50_000 };
const GRADER_CALL = { maxTokens: 6_000, effort: "medium" as Effort, timeoutMs: 60_000 };
const REQUEST_BUDGET_MS = 140_000;

// Formula sheets travel as the PDF itself (math survives) when small enough.
const DOC_MAX_BYTES = 8 * 1024 * 1024;
const DOC_MAX_PAGES = 10;
const DOC_SHEETS_MAX = 2;
// Budget estimate per attached PDF page: page text plus its image, ~3k tokens.
const DOC_CHARS_PER_PAGE = 9_000;
const PAST_EXAMS_MAX = 3;

// The iMessage agent's service caller (see the header) may only do these.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_CALLER_ACTIONS = new Set(["generate_questions", "submit_attempt"]);

const SLOW_MESSAGE = "Writing questions took longer than expected. Please try again.";
const UNAVAILABLE_MESSAGE = "Polya couldn't work on that just now. Please try again in a moment.";

interface StudyBody {
  action?: unknown;
  exam_id?: unknown;
  topic_id?: unknown;
  question_id?: unknown;
  attempt_id?: unknown;
  responses?: unknown;
  note?: unknown;
  mock_id?: unknown;
  answers?: unknown;
  item_id?: unknown;
  done?: unknown;
  stream?: unknown;
}

interface ExamRow {
  id: string;
  course_id: string;
  title: string;
  exam_date: string | null;
  scope_note: string | null;
  examples_note: string | null;
}

interface SourceRow {
  id: string;
  title: string;
  source_kind: string;
  storage_path: string | null;
  page_count: number | null;
  size_bytes: number | null;
  status: string;
}

type DocumentBlock = {
  type: "document";
  source: { type: "base64"; media_type: "application/pdf"; data: string };
  title: string;
  cache_control?: { type: "ephemeral" };
};

function requireId(value: unknown, what: string): string {
  if (!isRecordId(value)) {
    throw new HttpError(`Missing or invalid ${what}.`, 400);
  }
  return value;
}

interface Caller {
  id: string;
  /** The iMessage agent acting for a linked student (service-role key), not the browser. */
  service: boolean;
}

/** The signed-in student, or the student the iMessage agent names for an allowed action. */
async function resolveCaller(request: Request, action: unknown): Promise<Caller> {
  const named = request.headers.get("x-polya-user-id");
  if (named === null) {
    const user = await requireAuthUser(request);
    return { id: user.id, service: false };
  }
  if (typeof action !== "string" || !SERVICE_CALLER_ACTIONS.has(action)) {
    throw new HttpError("That action needs a signed-in student.", 403);
  }
  const id = requireId(named, "student");
  if (!(await isServiceKeyFor(bearerToken(request), id))) throw new HttpError("Unauthorized", 401);
  return { id, service: true };
}

/**
 * True when `key` is this project's service-role key and `userId` is a real
 * account: GoTrue answers an admin lookup only for a service-role key. Asking
 * GoTrue (rather than comparing with this function's own copy of the key)
 * accepts every valid form of the key and doesn't lean on the gateway's JWT
 * check being on.
 */
async function isServiceKeyFor(key: string, userId: string): Promise<boolean> {
  if (!key || !SUPABASE_URL) return false;
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const user = (await response.json().catch(() => null)) as { id?: unknown } | null;
    return user?.id === userId;
  } catch {
    return false;
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
  }

  const parsed = await readJsonCapped<StudyBody>(request, STUDY_MAX_BODY_BYTES);
  if (!parsed.ok) {
    return parsed.status === 413
      ? json({ error: "That request is too large.", code: "too_large" }, 413)
      : json({ error: "Invalid request body.", code: "bad_request" }, 400);
  }
  const body = parsed.value;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Invalid request body.", code: "bad_request" }, 400);
  }

  try {
    const user = await resolveCaller(request, body.action);

    if (!(await claimRateLimit(service, `user:${user.id}`, STUDY_HOURLY_BUCKET, STUDY_HOURLY_LIMIT, HOUR_SECONDS))) {
      return rateLimitedResponse({
        message: "You're going quickly. Take a short break and try again in a little while.",
        headers: corsHeaders,
      });
    }

    switch (body.action) {
      case "propose_topics":
        return await proposeTopics(user.id, requireId(body.exam_id, "exam"));
      case "generate_questions":
        return await generateQuestions(
          request,
          user,
          requireId(body.exam_id, "exam"),
          requireId(body.topic_id, "topic"),
          body.stream === true,
        );
      case "submit_attempt":
        return await submitAttempt(user.id, requireId(body.question_id, "question"), body.responses, body.attempt_id);
      case "flag_question":
        return await flagQuestion(user.id, requireId(body.question_id, "question"), body.note);
      case "build_mock":
        return await buildMock(request, user.id, requireId(body.mock_id, "mock exam"));
      case "start_mock":
        return await startMock(user.id, requireId(body.mock_id, "mock exam"));
      case "submit_mock":
        return await submitMock(user.id, requireId(body.mock_id, "mock exam"), body.answers);
      case "toggle_plan_item":
        return await togglePlanItem(user.id, requireId(body.exam_id, "exam"), body.item_id, body.done);
      default:
        return json({ error: "Unknown action", code: "bad_request" }, 400);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      const code = error.status === 401
        ? "unauthorized"
        : error.status === 403
        ? "forbidden"
        : error.status === 404
        ? "not_found"
        : error.status === 409
        ? "conflict"
        : "bad_request";
      return json({ error: error.message, code }, error.status);
    }
    console.error("[polya-study] error:", error);
    return json({ error: UNAVAILABLE_MESSAGE, code: "internal" }, 500);
  }
});

// ---------------------------------------------------------------------------
// Loading what a prompt needs (service role, always filtered by the owner).
// ---------------------------------------------------------------------------
async function loadExam(userId: string, examId: string): Promise<ExamRow> {
  const { data } = await service
    .from("polya_exams")
    .select("id, course_id, title, exam_date, scope_note, examples_note")
    .eq("id", examId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new HttpError("That exam isn't available.", 404);
  return data as ExamRow;
}

async function examContext(userId: string, exam: ExamRow): Promise<ExamContext> {
  const { data } = await service
    .from("polya_courses")
    .select("name")
    .eq("id", exam.course_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new HttpError("That course isn't in your library.", 404);
  return {
    courseName: String(data.name ?? "Course"),
    examTitle: exam.title,
    examDate: exam.exam_date,
    scopeNote: exam.scope_note,
    examplesNote: exam.examples_note,
  };
}

/** Not knowing the student's mode means the strictest one, as in the tutor and coach. */
async function courseMode(userId: string, courseId: string): Promise<PolicyMode> {
  const { data, error } = await service
    .from("polya_course_policies")
    .select("mode")
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) console.error("[polya-study] study mode lookup failed:", error.message);
  return error ? "practice" : normalizeMode((data as { mode?: string } | null)?.mode);
}

/** The files the student marked for this exam, by kind: read, and not a key this mode withholds. */
async function markedFiles(userId: string, examId: string, mode: PolicyMode): Promise<{ sheets: SourceRow[]; pastExams: SourceRow[] }> {
  const { data } = await service
    .from("polya_exam_sources")
    .select("kind, source:polya_sources(id, title, source_kind, storage_path, page_count, size_bytes, status, content_role, module_name, folder_path)")
    .eq("exam_id", examId)
    .eq("user_id", userId);
  const rows = (data ?? []) as unknown as { kind: string; source: (SourceRow & KeySignals) | null }[];
  const ready = (kind: string) =>
    rows.flatMap(({ kind: marked, source }) => marked === kind && source?.status === "ready" && !keyIsWithheld(source, mode) ? [source] : []);
  return { sheets: ready("formula_sheet"), pastExams: ready("past_exam") };
}

async function sourceText(userId: string, sourceId: string, maxChars: number): Promise<string> {
  const { data } = await service
    .from("polya_content_units")
    .select("content, ordinal")
    .eq("source_id", sourceId)
    .eq("user_id", userId)
    .eq("unit_type", "chunk")
    .lt("ordinal", STAGED)
    .order("ordinal", { ascending: true })
    .limit(40);
  let text = "";
  for (const row of (data ?? []) as { content: string }[]) {
    if (text.length >= maxChars) break;
    text += `${text ? "\n" : ""}${row.content}`;
  }
  return text.slice(0, maxChars);
}

/** Small formula-sheet PDFs ride along whole; anything else as its text.
 * `cache` puts a breakpoint after the documents; leave it off for a call
 * nothing reads back, since a cache write costs more than plain input. */
async function formulaSheetInputs(userId: string, sheets: SourceRow[], cache = true): Promise<{
  documents: DocumentBlock[];
  excerpts: Excerpt[];
  docChars: number;
}> {
  const documents: DocumentBlock[] = [];
  const excerpts: Excerpt[] = [];
  let docChars = 0;
  for (const sheet of sheets.slice(0, DOC_SHEETS_MAX)) {
    const attachable = sheet.source_kind === "pdf" && sheet.storage_path && sheet.size_bytes !== null &&
      sheet.size_bytes <= DOC_MAX_BYTES && (sheet.page_count ?? DOC_MAX_PAGES + 1) <= DOC_MAX_PAGES;
    if (attachable) {
      try {
        const bytes = new Uint8Array(await downloadFromStorage(sheet.storage_path!));
        documents.push({
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: bytesToBase64(bytes) },
          title: sheet.title.slice(0, 200),
        });
        docChars += (sheet.page_count ?? 1) * DOC_CHARS_PER_PAGE;
        continue;
      } catch (error) {
        console.warn("[polya-study] formula sheet download failed; using its text:", error);
      }
    }
    excerpts.push({ title: sheet.title, text: await sourceText(userId, sheet.id, 6_000) });
  }
  // One cache breakpoint after the documents: the same exam's sheets repeat
  // across calls, so later calls within a few minutes read them from cache.
  // The cache is a prefix match and the system prompt comes first, so a
  // writer call reads only an earlier writer call's entry (checker likewise).
  if (cache && documents.length > 0) documents[documents.length - 1]!.cache_control = { type: "ephemeral" };
  return { documents, excerpts, docChars };
}

/** Claims the Anthropic budget for one call, then makes it. */
async function budgetedCall(
  userId: string,
  inputChars: number,
  call: { maxTokens: number; effort: Effort; timeoutMs: number },
  args: { system: string; content: unknown[]; schema: Record<string, unknown>; onText?: (text: string) => void },
): Promise<ClaudeJsonResult | "busy"> {
  const units = estimateModelUnits(STUDY_MODEL, inputChars, call.maxTokens);
  if ((await claimAiBudget(service, "anthropic", userId, units)) !== "ok") return "busy";
  const result = await callClaudeJson({
    apiKey: ANTHROPIC_KEY,
    model: STUDY_MODEL,
    system: args.system,
    content: args.content,
    schema: args.schema,
    maxTokens: call.maxTokens,
    effort: call.effort,
    timeoutMs: call.timeoutMs,
    onText: args.onText,
  });
  if (result.ok) {
    const u = result.usage;
    console.info(
      `[polya-study] usage: in ${u.input_tokens}, out ${u.output_tokens}, cache write ${u.cache_creation_input_tokens}, cache read ${u.cache_read_input_tokens}`,
    );
  }
  return result;
}

// ---------------------------------------------------------------------------
// propose_topics
// ---------------------------------------------------------------------------
async function proposeTopics(userId: string, examId: string): Promise<Response> {
  const exam = await loadExam(userId, examId);
  const context = await examContext(userId, exam);

  const { count } = await service
    .from("polya_study_topics")
    .select("id", { count: "exact", head: true })
    .eq("exam_id", exam.id)
    .eq("user_id", userId);
  if ((count ?? 0) > 0) throw new HttpError("This exam already has topics.", 409);

  if (!(await withinDailyCap(service, userId, STUDY_TOPICS_DAILY_BUCKET, STUDY_TOPICS_DAILY_LIMIT))) {
    return rateLimitedResponse({
      message: "You've set up topics several times today. Try again tomorrow, or add topics yourself.",
      headers: corsHeaders,
    });
  }

  const [{ data: files }, { sheets, pastExams }, { data: syllabusUnits }] = await Promise.all([
    service
      .from("polya_sources")
      .select("id, title, module_name")
      .eq("course_id", exam.course_id)
      .eq("user_id", userId)
      .eq("status", "ready")
      .order("created_at", { ascending: true })
      .limit(150),
    courseMode(userId, exam.course_id).then((mode) => markedFiles(userId, exam.id, mode)),
    service
      .from("polya_content_units")
      .select("content")
      .eq("course_id", exam.course_id)
      .eq("user_id", userId)
      .eq("content_role", "syllabus")
      .order("ordinal", { ascending: true })
      .limit(6),
  ]);
  const fileRows = (files ?? []) as { id: string; title: string; module_name: string | null }[];
  // Topics are proposed once per exam, so nothing reads a document cache back.
  const sheetInputs = await formulaSheetInputs(userId, sheets, false);
  const pastExcerpts = await Promise.all(
    pastExams.slice(0, PAST_EXAMS_MAX).map(async (s) => ({ title: s.title, text: await sourceText(userId, s.id, 2_500) })),
  );

  const text = topicsUserText({
    exam: context,
    files: fileRows.map((f) => ({ title: f.title, module: f.module_name })),
    formulaSheets: sheetInputs.excerpts,
    pastExams: pastExcerpts,
    syllabus: ((syllabusUnits ?? []) as { content: string }[]).map((u) => u.content).join("\n") || null,
  });
  const result = await budgetedCall(
    userId,
    TOPICS_SYSTEM.length + text.length + sheetInputs.docChars,
    TOPICS_CALL,
    { system: TOPICS_SYSTEM, content: [...sheetInputs.documents, { type: "text", text }], schema: TOPICS_SCHEMA },
  );
  if (result === "busy") return aiBusyResponse({ headers: corsHeaders });
  if (!result.ok) {
    console.error(`[polya-study] topics call failed: ${result.failure} ${result.detail}`);
    return json({ error: UNAVAILABLE_MESSAGE, code: result.failure === "timeout" ? "slow" : "unavailable" }, 503);
  }
  const topics = parseTopicsOutput(result.value, fileRows.length);
  if (!topics) {
    return json({ error: "Polya couldn't find clear topics for this exam. Try adding the scope or marking the formula sheet.", code: "no_topics" }, 422);
  }

  const { data: inserted, error } = await service
    .from("polya_study_topics")
    .insert(
      topics.map((topic, i) => ({
        user_id: userId,
        exam_id: exam.id,
        position: i,
        title: topic.title,
        summary: topic.summary || null,
        key_formulas: topic.key_formulas,
        source_ids: topic.source_indexes.map((index) => fileRows[index]!.id),
        origin: "proposed",
      })),
    )
    .select("id, position, title, summary, key_formulas, source_ids, origin");
  if (error) throw error;
  await trackServer(userId, "study_topics_suggested", exam.course_id, { topics: topics.length });
  return json({ topics: inserted ?? [] });
}

// ---------------------------------------------------------------------------
// generate_questions
// ---------------------------------------------------------------------------
interface TopicInput {
  id: string;
  title: string;
  summary: string | null;
  key_formulas: string[];
}

async function loadTopic(userId: string, examId: string, topicId: string): Promise<TopicInput> {
  const { data: topicRow } = await service
    .from("polya_study_topics")
    .select("id, title, summary, key_formulas")
    .eq("id", topicId)
    .eq("exam_id", examId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!topicRow) throw new HttpError("That topic isn't available.", 404);
  return topicRow as TopicInput;
}

async function generateQuestions(
  request: Request,
  caller: Caller,
  examId: string,
  topicId: string,
  stream: boolean,
): Promise<Response> {
  const started = Date.now();
  const userId = caller.id;
  const exam = await loadExam(userId, examId);
  const topic = await loadTopic(userId, exam.id, topicId);

  if (!(await withinDailyCap(service, userId, STUDY_WRITE_DAILY_BUCKET, STUDY_WRITE_DAILY_LIMIT))) {
    return rateLimitedResponse({
      message: "That's today's limit for new questions. Questions you missed will still come back for review.",
      headers: corsHeaders,
    });
  }

  const write = (each?: EachQuestion) =>
    writeVerifiedBatch(request, userId, exam, topic, {
      allowWritten: false,
      started,
      serviceCaller: caller.service,
      each,
    });
  if (stream) return streamQuestions(write);
  const batch = await write();
  if (!batch.ok) return batch.response;
  return json({ questions: batch.saved, written: batch.written, kept: batch.saved.length });
}

type WriteStage = "reading" | "writing" | "checking";

/** Checks and hands over each question as soon as it's written, instead of the batch at the end. */
interface EachQuestion {
  onStage: (stage: WriteStage) => void;
  onSaved: (question: SavedQuestion) => void;
}

function streamQuestions(write: (each: EachQuestion) => Promise<BatchOutcome>): Response {
  const encoder = new TextEncoder();
  let open = true;
  async function run(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    const send = (event: string, data: unknown) => {
      if (open) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    };
    try {
      const batch = await write({
        onStage: (stage) => send("stage", { stage }),
        onSaved: (question) => send("question", { question }),
      });
      if (batch.ok) send("done", { kept: batch.saved.length });
      else send("error", await batch.response.json());
    } catch (error) {
      console.error("[polya-study] error:", error);
      send("error", { error: UNAVAILABLE_MESSAGE, code: "internal" });
    }
    if (open) controller.close();
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // The student may leave mid-write; what's written is still checked and saved for next time.
      const running = run(controller);
      const { EdgeRuntime } = globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } };
      EdgeRuntime?.waitUntil(running);
    },
    cancel() {
      open = false;
    },
  });
  return new Response(stream, {
    headers: { ...corsHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
}

interface SavedQuestion {
  id: string;
  topic_id: string;
  stem: string;
  parts: PublicPart[];
  sources: unknown;
  status: string;
  created_at: string;
}

type BatchOutcome = { ok: true; saved: SavedQuestion[]; written: number } | { ok: false; response: Response };

/**
 * One checked batch for a topic: write, check every key by fixed rules, have
 * an independent solve that never saw the keys agree, and save what passed.
 * The caller checks its own daily cap first.
 */
async function writeVerifiedBatch(
  request: Request,
  userId: string,
  exam: ExamRow,
  topic: TopicInput,
  options: { allowWritten: boolean; started: number; serviceCaller?: boolean; each?: EachQuestion },
): Promise<BatchOutcome> {
  const { each } = options;
  each?.onStage("reading");
  const [context, mode] = await Promise.all([examContext(userId, exam), courseMode(userId, exam.course_id)]);

  // Course evidence for the topic (the same retrieval as the tutor). Its
  // query embedding is metered on the shared Gemini budget. The iMessage
  // caller has no student session, so it reads through the user-scoped twins.
  const query = [topic.title, topic.summary ?? "", ...topic.key_formulas].join(" ").slice(0, 1_500);
  if ((await claimAiBudget(service, "gemini", userId, estimateEmbeddingUnits(query.length))) !== "ok") {
    return { ok: false, response: aiBusyResponse({ headers: corsHeaders }) };
  }
  const units = options.serviceCaller
    ? await retrieve(service, exam.course_id, query, excludedRolesFor(mode), userId)
    : await retrieve(createUserClient(request), exam.course_id, query, excludedRolesFor(mode));
  const sources: EvidenceSource[] = buildSources(units, mode);
  const evidence = evidenceBlock(sources, units);

  const { sheets, pastExams } = await markedFiles(userId, exam.id, mode);
  const sheetInputs = await formulaSheetInputs(userId, sheets);
  const pastExcerpts = await pastExamExcerpts(userId, pastExams, topic.title);
  const { data: recent } = await service
    .from("polya_practice_questions")
    .select("stem")
    .eq("topic_id", topic.id)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(10);

  const saved: SavedQuestion[] = [];
  const dropped: string[] = [];

  /** An independent solve that never sees the keys; what it agrees with is saved. */
  async function checkAndSave(prepared: PreparedQuestion[]): Promise<Response | null> {
    const remaining = REQUEST_BUDGET_MS - (Date.now() - options.started);
    if (remaining < 15_000) return json({ error: SLOW_MESSAGE, code: "slow" }, 503);
    const checkerText = checkerUserText({
      evidence,
      formulaSheets: sheetInputs.excerpts,
      questions: prepared.map((q, i) => questionForChecker(i, q)),
    });
    const checked = await budgetedCall(
      userId,
      CHECKER_SYSTEM.length + checkerText.length + sheetInputs.docChars,
      { ...CHECKER_CALL, timeoutMs: Math.min(CHECKER_CALL.timeoutMs, remaining - 5_000) },
      { system: CHECKER_SYSTEM, content: [...sheetInputs.documents, { type: "text", text: checkerText }], schema: CHECKER_SCHEMA },
    );
    if (checked === "busy") return aiBusyResponse({ headers: corsHeaders });
    if (!checked.ok) return writeFailure("checker", checked);
    const answers = parseCheckerOutput(checked.value) ?? [];
    for (const [i, question] of prepared.entries()) {
      const agreement = checkAgreement(question.keys, answers[i]);
      if (agreement.agree) await save(question);
      else dropped.push(agreement.reason);
    }
    return null;
  }

  async function save(question: PreparedQuestion): Promise<void> {
    const { data: row, error } = await service
      .from("polya_practice_questions")
      .insert({
        user_id: userId,
        course_id: exam.course_id,
        exam_id: exam.id,
        topic_id: topic.id,
        stem: question.stem,
        parts: question.parts,
        sources: studentSources(sources, mode),
        model: STUDY_MODEL,
      })
      .select("id, topic_id, stem, parts, sources, status, created_at")
      .single();
    if (error || !row) throw error ?? new Error("question insert returned nothing");
    const { error: keyError } = await service.from("polya_practice_keys").insert({
      question_id: row.id,
      user_id: userId,
      answers: question.keys,
      explanation: question.explanation,
      verification: { checked_by: STUDY_MODEL, agreed: true, dropped_in_batch: dropped.length },
    });
    if (keyError) {
      // A question without its key could never be graded: remove it.
      await service.from("polya_practice_questions").delete().eq("id", row.id);
      throw keyError;
    }
    saved.push(row as SavedQuestion);
    each?.onSaved(row as SavedQuestion);
  }

  let drafted = 0;
  let writing = true;
  let checking = 0;
  const checks: Promise<Response | null>[] = [];

  /** Fixed-rule checks on every key, then the independent solve for what passes. */
  function take(drafts: WriterQuestion[]): void {
    const prepared: PreparedQuestion[] = [];
    for (const draft of drafts.slice(0, QUESTIONS_PER_CALL - drafted)) {
      const result = prepareQuestion(draft, sources.length);
      if (result.ok) prepared.push(result.question);
      else dropped.push(result.reason);
    }
    drafted += drafts.length;
    if (prepared.length === 0) return;
    checking++;
    each?.onStage("checking");
    checks.push(
      checkAndSave(prepared)
        .catch((error) => {
          console.error("[polya-study] check failed:", error);
          return json({ error: UNAVAILABLE_MESSAGE, code: "internal" }, 500);
        })
        .finally(() => {
          checking--;
          if (writing && checking === 0) each?.onStage("writing");
        }),
    );
  }

  const writerSystem = options.allowWritten ? WRITER_SYSTEM_FR : WRITER_SYSTEM;
  const writerText = writerUserText({
    exam: context,
    topic,
    evidence,
    formulaSheets: sheetInputs.excerpts,
    pastExams: pastExcerpts,
    recentStems: ((recent ?? []) as { stem: string }[]).map((r) => r.stem),
    count: QUESTIONS_PER_CALL,
  });
  const items = new JsonItems();
  each?.onStage("writing");
  const written = await budgetedCall(
    userId,
    writerSystem.length + writerText.length + sheetInputs.docChars,
    WRITER_CALL,
    {
      system: writerSystem,
      content: [...sheetInputs.documents, { type: "text", text: writerText }],
      schema: options.allowWritten ? WRITER_SCHEMA_FR : WRITER_SCHEMA,
      onText: each && ((text) => {
        for (const item of items.push(text)) take(parseWriterOutput({ questions: [item] }) ?? []);
      }),
    },
  );
  writing = false;
  if (written !== "busy" && written.ok && !each) take(parseWriterOutput(written.value) ?? []);
  const failed = (await Promise.all(checks)).find((response) => response !== null);
  if (dropped.length > 0) console.info(`[polya-study] dropped ${dropped.length}: ${dropped.join(" | ").slice(0, 600)}`);
  // A question that passed its own check stands, whatever happened to the rest.
  if (saved.length === 0) {
    if (written === "busy") return { ok: false, response: aiBusyResponse({ headers: corsHeaders }) };
    if (!written.ok) return { ok: false, response: writeFailure("writer", written) };
    if (failed) return { ok: false, response: failed };
  }

  await trackServer(userId, "study_questions_written", exam.course_id, {
    written: drafted,
    kept: saved.length,
    with_written_parts: options.allowWritten,
  });
  return { ok: true, saved, written: drafted };
}

/** Up to three past-exam excerpts on this topic, else each one's opening. */
async function pastExamExcerpts(userId: string, pastExams: SourceRow[], topicTitle: string): Promise<Excerpt[]> {
  if (pastExams.length === 0) return [];
  const titles = new Map(pastExams.map((s) => [s.id, s.title]));
  const { data } = await service
    .from("polya_content_units")
    .select("source_id, content")
    .in("source_id", [...titles.keys()])
    .eq("user_id", userId)
    .lt("ordinal", STAGED)
    .textSearch("search_vector", topicTitle, { type: "websearch", config: "english" })
    .limit(PAST_EXAMS_MAX);
  const hits = (data ?? []) as { source_id: string; content: string }[];
  if (hits.length > 0) return hits.map((h) => ({ title: titles.get(h.source_id) ?? "Past exam", text: h.content }));
  return await Promise.all(
    pastExams.slice(0, PAST_EXAMS_MAX).map(async (s) => ({ title: s.title, text: await sourceText(userId, s.id, 2_500) })),
  );
}

function writeFailure(stage: string, result: Extract<ClaudeJsonResult, { ok: false }>): Response {
  console.error(`[polya-study] ${stage} failed: ${result.failure} ${result.detail}`);
  if (result.failure === "timeout") return json({ error: SLOW_MESSAGE, code: "slow" }, 503);
  if (result.failure === "refusal") {
    return json({ error: "Polya couldn't write questions on this topic. Try another topic.", code: "declined" }, 422);
  }
  return json({ error: UNAVAILABLE_MESSAGE, code: "unavailable" }, 503);
}

// ---------------------------------------------------------------------------
// Written parts: one rubric-grader call for every written answer in a
// submission. Blank answers aren't sent (they score 0 without a model).
// ---------------------------------------------------------------------------
type WrittenWork = { item: GraderItem; question: number; part: number };

function writtenWork(
  questions: readonly { stem: string; parts: PublicPart[]; keys: PartKey[]; responses: PartResponse[] }[],
): WrittenWork[] {
  const work: WrittenWork[] = [];
  questions.forEach((q, qi) => {
    q.keys.forEach((key, pi) => {
      const response = q.responses[pi];
      if (key.kind !== "free_response" || !response || response.kind !== "free_response" || isBlankResponse(response)) return;
      const part = q.parts[pi];
      work.push({
        question: qi,
        part: pi,
        item: {
          item: work.length + 1,
          stem: q.stem,
          prompt: part?.prompt ?? "",
          rubric: key.rubric,
          modelAnswer: key.model_answer,
          points: key.points,
          answer: response.text,
        },
      });
    });
  });
  return work;
}

/** Grades written work; per question, a map from part index to its grade. */
async function gradeWritten(
  userId: string,
  work: readonly WrittenWork[],
): Promise<Map<number, Map<number, WrittenGrade>> | Response> {
  const byQuestion = new Map<number, Map<number, WrittenGrade>>();
  if (work.length === 0) return byQuestion;
  if (!(await withinDailyCap(service, userId, STUDY_GRADE_DAILY_BUCKET, STUDY_GRADE_DAILY_LIMIT))) {
    return rateLimitedResponse({
      message: "That's today's limit for checking written answers. Try again tomorrow.",
      headers: corsHeaders,
    });
  }
  const text = graderUserText(work.map((w) => w.item));
  const result = await budgetedCall(userId, GRADER_SYSTEM.length + text.length, GRADER_CALL, {
    system: GRADER_SYSTEM,
    content: [{ type: "text", text }],
    schema: GRADER_SCHEMA,
  });
  if (result === "busy") return aiBusyResponse({ headers: corsHeaders });
  if (!result.ok) {
    console.error(`[polya-study] grader failed: ${result.failure} ${result.detail}`);
    return json({
      error: "Polya couldn't read your written answer just now. Your answer is still here; please try again.",
      code: result.failure === "timeout" ? "slow" : "unavailable",
    }, 503);
  }
  const grades = parseGraderOutput(
    result.value,
    work.map((w) => ({ item: w.item.item, points: w.item.points, rubricCount: w.item.rubric.length })),
  );
  if (!grades) {
    return json({ error: "Polya couldn't read your written answer just now. Please try again.", code: "unavailable" }, 503);
  }
  for (const w of work) {
    const map = byQuestion.get(w.question) ?? new Map<number, WrittenGrade>();
    map.set(w.part, grades.get(w.item.item)!);
    byQuestion.set(w.question, map);
  }
  return byQuestion;
}

/** Question ids held by the student's mock exams that aren't handed in yet. */
async function reservedQuestionIds(userId: string, exceptMockId?: string): Promise<Set<string>> {
  const { data } = await service
    .from("polya_mock_exams")
    .select("id, question_ids")
    .eq("user_id", userId)
    .in("status", ["building", "ready", "in_progress"]);
  const ids = new Set<string>();
  for (const row of (data ?? []) as { id: string; question_ids: string[] }[]) {
    if (row.id === exceptMockId) continue;
    for (const id of row.question_ids ?? []) ids.add(id);
  }
  return ids;
}

const attemptTopicIds = (question: { topic_id: string; topic_ids?: string[] | null }) =>
  question.topic_ids && question.topic_ids.length > 0 ? question.topic_ids : [question.topic_id];

const partQuestions = (stem: string, parts: readonly PublicPart[]) => parts.map(({ prompt }) => ({ stem, prompt }));

// ---------------------------------------------------------------------------
// submit_attempt
// ---------------------------------------------------------------------------
interface SavedAttempt {
  id: string;
  created_at: string;
  topic_ids: string[];
  results: unknown;
  score: number;
  all_correct: boolean;
}

const ATTEMPT_COLUMNS = "id, created_at, topic_ids, results, score, all_correct";

// `rawAttemptId` is the page's own id for this answer. Sent again after a dropped
// connection, the answer that was already graded comes back instead of counting twice.
async function submitAttempt(
  userId: string,
  questionId: string,
  rawResponses: unknown,
  rawAttemptId: unknown,
): Promise<Response> {
  const attemptId = isRecordId(rawAttemptId) ? rawAttemptId : null;
  const responses = parseResponses(rawResponses);
  if (!responses) throw new HttpError("Those answers couldn't be read.", 400);

  const [{ data: question }, { data: key }, reserved] = await Promise.all([
    service
      .from("polya_practice_questions")
      .select("id, exam_id, topic_id, topic_ids, course_id, stem, parts, sources")
      .eq("id", questionId)
      .eq("user_id", userId)
      .maybeSingle(),
    service
      .from("polya_practice_keys")
      .select("answers, explanation")
      .eq("question_id", questionId)
      .eq("user_id", userId)
      .maybeSingle(),
    reservedQuestionIds(userId),
  ]);
  if (!question || !key) throw new HttpError("That question isn't available.", 404);
  // A question waiting in a mock exam can't be answered (and its key read) early.
  if (reserved.has(questionId)) {
    throw new HttpError("This question is part of a mock exam you haven't handed in yet.", 409);
  }

  const keys = key.answers as PartKey[];
  const courseId = question.course_id as string;
  const reply = async (attempt: SavedAttempt) => {
    const mode = await courseMode(userId, courseId);
    const [shownSources] = await closeKeySources(service, mode, [question.sources], userId);
    const { id: attempt_id, ...graded } = attempt;
    return json({ attempt_id, ...graded, answers: keys, explanation: key.explanation, sources: shownSources });
  };
  if (attemptId) {
    const { data: saved, error: savedError } = await service
      .from("polya_practice_attempts")
      .select(ATTEMPT_COLUMNS)
      .eq("id", attemptId)
      .eq("user_id", userId)
      .eq("question_id", questionId)
      .maybeSingle();
    if (savedError) throw savedError;
    if (saved) return await reply(saved as SavedAttempt);
  }

  const parts = question.parts as PublicPart[];
  const questions = partQuestions(question.stem as string, parts);
  // Check every other part first, so a typo doesn't spend a grader call.
  if (responses.length !== keys.length) {
    return json({ error: "Answer each part of the question once.", code: "bad_answer", part: 0 }, 400);
  }
  for (const [i, k] of keys.entries()) {
    if (k.kind === "free_response") {
      if (isBlankResponse(responses[i])) {
        return json({ error: "Write your answer before submitting.", code: "bad_answer", part: i }, 400);
      }
      continue;
    }
    const checked = gradePart(k, responses[i]!, { question: questions[i] });
    if (!checked.ok) return json({ error: checked.message, code: "bad_answer", part: i }, 400);
  }

  const written = await gradeWritten(userId, writtenWork([{ stem: question.stem as string, parts, keys, responses }]));
  if (written instanceof Response) return written;
  const graded = gradeAttempt(keys, responses, { written: written.get(0), questions });
  if (!graded.ok) {
    return json({ error: graded.message, code: "bad_answer", part: graded.partIndex }, 400);
  }

  const { data: attempt, error } = await service
    .from("polya_practice_attempts")
    .insert({
      ...(attemptId ? { id: attemptId } : {}),
      user_id: userId,
      question_id: question.id,
      exam_id: question.exam_id,
      topic_id: question.topic_id,
      topic_ids: attemptTopicIds(question as { topic_id: string; topic_ids: string[] | null }),
      responses,
      results: graded.grade.results,
      score: graded.grade.score,
      all_correct: graded.grade.allCorrect,
    })
    .select(ATTEMPT_COLUMNS)
    .single();
  if (error) throw error;

  const [response] = await Promise.all([
    reply(attempt as SavedAttempt),
    trackServer(userId, "study_attempt", courseId, {
      score: graded.grade.score,
      written_parts: written.get(0)?.size ?? 0,
    }),
  ]);
  return response;
}

// ---------------------------------------------------------------------------
// flag_question
// ---------------------------------------------------------------------------
async function flagQuestion(userId: string, questionId: string, rawNote: unknown): Promise<Response> {
  const note = typeof rawNote === "string" ? rawNote.trim().slice(0, 1_000) : "";
  const { data, error } = await service
    .from("polya_practice_questions")
    .update({ status: "flagged" })
    .eq("id", questionId)
    .eq("user_id", userId)
    .select("id, course_id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError("That question isn't available.", 404);
  const { error: noteError } = await service
    .from("polya_practice_keys")
    .update({ flag_note: note || null, flagged_at: new Date().toISOString() })
    .eq("question_id", questionId)
    .eq("user_id", userId);
  if (noteError) throw noteError;
  await trackServer(userId, "study_question_reported", data.course_id as string, {});
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Mock exams
// ---------------------------------------------------------------------------
interface MockRow {
  id: string;
  exam_id: string;
  course_id: string;
  title: string;
  minutes: number;
  spec: unknown;
  question_ids: string[];
  status: "building" | "ready" | "in_progress" | "submitted";
  started_at: string | null;
  due_at: string | null;
  submitted_at: string | null;
  score: number | null;
  /** `{ claim }` while a hand-in is being graded, then the report. */
  report: unknown;
  updated_at: string;
}

const MOCK_COLUMNS = "id, exam_id, course_id, title, minutes, spec, question_ids, status, started_at, due_at, submitted_at, score, report, updated_at";

async function loadMock(userId: string, mockId: string): Promise<MockRow> {
  const { data } = await service
    .from("polya_mock_exams")
    .select(MOCK_COLUMNS)
    .eq("id", mockId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new HttpError("That mock exam isn't available.", 404);
  return data as MockRow;
}

async function buildMock(request: Request, userId: string, mockId: string): Promise<Response> {
  const started = Date.now();
  const mock = await loadMock(userId, mockId);
  const total = Number((mock.spec as { question_count?: unknown })?.question_count) || mock.question_ids.length;
  if (mock.status !== "building") return json({ status: mock.status, built: mock.question_ids.length, total });

  const exam = await loadExam(userId, mock.exam_id);
  const [{ data: topicRows }, { data: bankRows }, { data: attemptRows }, reserved] = await Promise.all([
    service.from("polya_study_topics").select("id, title, summary, key_formulas").eq("exam_id", exam.id).eq("user_id", userId),
    service
      .from("polya_practice_questions")
      .select("id, topic_id, status, origin, created_at")
      .eq("exam_id", exam.id)
      .eq("user_id", userId)
      .limit(1_000),
    service.from("polya_practice_attempts").select("question_id").eq("exam_id", exam.id).eq("user_id", userId).limit(5_000),
    reservedQuestionIds(userId, mock.id),
  ]);
  const topics = (topicRows ?? []) as TopicInput[];
  const spec = validateMockSpec(mock.spec, topics.map((t) => t.id));
  if (!spec.ok) throw new HttpError("This exam's topics changed since the mock was set up. Ask Polya for a new one.", 409);
  const bank = (bankRows ?? []) as BankQuestion[];
  const attempted = new Set(((attemptRows ?? []) as { question_id: string }[]).map((a) => a.question_id));

  let picked = pickMockQuestions({ spec: spec.spec, have: mock.question_ids, bank, attemptedIds: attempted, reservedIds: reserved });
  let have = [...mock.question_ids, ...picked.chosen];
  let dailyCapReached = false;

  const target = biggestDeficit(picked.deficits, spec.spec);
  if (target) {
    if (await withinDailyCap(service, userId, STUDY_MOCK_WRITE_DAILY_BUCKET, STUDY_MOCK_WRITE_DAILY_LIMIT)) {
      const topic = topics.find((t) => t.id === target)!;
      const batch = await writeVerifiedBatch(request, userId, exam, topic, { allowWritten: spec.spec.free_response, started });
      if (!batch.ok) {
        // Keep what was picked so far; the browser can try the next step again.
        await service.from("polya_mock_exams").update({ question_ids: have }).eq("id", mock.id).eq("status", "building");
        return batch.response;
      }
      picked = pickMockQuestions({
        spec: spec.spec,
        have,
        bank: [...bank, ...batch.saved.map((q) => ({ ...q, origin: "bank" }))],
        attemptedIds: attempted,
        reservedIds: reserved,
      });
      have = [...have, ...picked.chosen];
    } else {
      dailyCapReached = true;
    }
  }

  // Ready when full, or when nothing more can be written today and there's
  // enough for a real (shorter) mock.
  const full = have.length >= spec.spec.question_count;
  const stuck = dailyCapReached && have.length >= MOCK_MIN_QUESTIONS;
  const status = full || stuck ? "ready" : "building";
  if (dailyCapReached && !stuck) {
    await service.from("polya_mock_exams").update({ question_ids: have }).eq("id", mock.id).eq("status", "building");
    return rateLimitedResponse({
      message: "Polya has written as many new questions as it can today. Try again tomorrow to finish this mock exam.",
      headers: corsHeaders,
    });
  }
  const { error } = await service
    .from("polya_mock_exams")
    .update({ question_ids: have.slice(0, spec.spec.question_count), status })
    .eq("id", mock.id)
    .eq("status", "building");
  if (error) throw error;
  return json({ status, built: Math.min(have.length, spec.spec.question_count), total: spec.spec.question_count, short: stuck && !full });
}

async function mockQuestions(userId: string, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const { data } = await service
    .from("polya_practice_questions")
    .select("id, topic_id, topic_ids, stem, parts, sources")
    .in("id", ids as string[])
    .eq("user_id", userId);
  const byId = new Map(((data ?? []) as { id: string }[]).map((q) => [q.id, q]));
  return ids.map((id) => byId.get(id)).filter(Boolean) as {
    id: string;
    topic_id: string;
    topic_ids: string[] | null;
    stem: string;
    parts: PublicPart[];
    sources: unknown;
  }[];
}

async function startMock(userId: string, mockId: string): Promise<Response> {
  let mock = await loadMock(userId, mockId);
  if (mock.status === "building") throw new HttpError("This mock exam isn't ready yet.", 409);
  if (mock.status === "submitted") throw new HttpError("This mock exam was already handed in.", 409);
  if (mock.status === "ready") {
    const now = Date.now();
    const { data, error } = await service
      .from("polya_mock_exams")
      .update({
        status: "in_progress",
        started_at: new Date(now).toISOString(),
        due_at: new Date(now + mock.minutes * 60_000).toISOString(),
      })
      .eq("id", mock.id)
      .eq("user_id", userId)
      .eq("status", "ready")
      .select(MOCK_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    // Another tab may have started it a moment ago: use whatever is stored.
    mock = (data as MockRow | null) ?? (await loadMock(userId, mockId));
  }
  const questions = await mockQuestions(userId, mock.question_ids);
  return json({
    mock: { id: mock.id, title: mock.title, minutes: mock.minutes, status: mock.status, started_at: mock.started_at, due_at: mock.due_at },
    // The student sees topics only after handing in.
    questions: questions.map((q) => ({ id: q.id, stem: q.stem, parts: q.parts })),
    server_now: new Date().toISOString(),
  });
}

function blankResponses(parts: readonly PublicPart[]): PartResponse[] {
  return parts.map((part): PartResponse => {
    switch (part.kind) {
      case "numeric":
        return { kind: "numeric", answer: "" };
      case "mc":
        return { kind: "mc", choice: -1 };
      case "select_all":
        return { kind: "select_all", choices: [] };
      case "free_response":
        return { kind: "free_response", text: "" };
    }
  });
}

function readMockAnswers(raw: unknown): Map<string, unknown> {
  const answers = new Map<string, unknown>();
  if (!Array.isArray(raw)) return answers;
  for (const entry of raw.slice(0, 12)) {
    if (entry && typeof entry === "object" && typeof (entry as { question_id?: unknown }).question_id === "string") {
      answers.set((entry as { question_id: string }).question_id, (entry as { responses?: unknown }).responses);
    }
  }
  return answers;
}

// The request grading a hand-in says it's still there this often, so one that
// died is taken over in seconds, not after the longest a grader may take.
const GRADING_BEAT_MS = 3_000;
const GRADING_GONE_MS = 15_000;
/** Leaves time to grade within REQUEST_BUDGET_MS once the wait is over. */
const HAND_IN_WAIT_MS = 70_000;

/**
 * One hand-in is graded at a time. Two devices often hand in together, when the
 * clock runs out on both: the second waits here for the first one's report.
 * Returns the claim to grade under, or null when the mock is already handed in.
 */
async function claimHandIn(userId: string, opened: MockRow): Promise<{ mock: MockRow; claim: string | null }> {
  const claim = crypto.randomUUID();
  const giveUp = Date.now() + HAND_IN_WAIT_MS;
  let mock = opened;
  while (mock.status === "in_progress") {
    if (mock.report === null || Date.now() - Date.parse(mock.updated_at) >= GRADING_GONE_MS) {
      const { data, error } = await service
        .from("polya_mock_exams")
        // The hand-in time is fixed by the first submit; a retry keeps it.
        .update({ submitted_at: mock.submitted_at ?? new Date().toISOString(), report: { claim } })
        .eq("id", mock.id)
        .eq("status", "in_progress")
        // Unchanged since it was read, so only one request can take it.
        .eq("updated_at", mock.updated_at)
        .select(MOCK_COLUMNS)
        .maybeSingle();
      if (error) throw error;
      if (data) return { mock: data as MockRow, claim };
    }
    if (Date.now() >= giveUp) throw new HttpError("Polya is still checking the answers you handed in. Try again in a moment.", 409);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    mock = await loadMock(userId, mock.id);
  }
  return { mock, claim: null };
}

/** Writes to a mock only while `claim` still holds it. False once another request took over. */
async function writeClaimed(mockId: string, claim: string, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await service
    .from("polya_mock_exams")
    .update(patch)
    .eq("id", mockId)
    .eq("status", "in_progress")
    .eq("report->>claim", claim)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

async function releaseHandIn(mockId: string, claim: string): Promise<void> {
  await writeClaimed(mockId, claim, { report: null })
    .catch((error) => console.error("[polya-study] hand-in wasn't released:", error.message));
}

async function submitMock(userId: string, mockId: string, rawAnswers: unknown): Promise<Response> {
  let mock = await loadMock(userId, mockId);
  const questions = await mockQuestions(userId, mock.question_ids);
  const review = async (report: unknown) => {
    const shown = await closeKeySources(service, await courseMode(userId, mock.course_id), questions.map((q) => q.sources), userId);
    const { data: attempts } = await service
      .from("polya_practice_attempts")
      .select("id, question_id, responses, results, score, all_correct")
      .eq("mock_id", mock.id)
      .eq("user_id", userId);
    const { data: keys } = await service
      .from("polya_practice_keys")
      .select("question_id, answers, explanation")
      .in("question_id", mock.question_ids)
      .eq("user_id", userId);
    const keyBy = new Map(((keys ?? []) as { question_id: string }[]).map((k) => [k.question_id, k]));
    const attemptBy = new Map(((attempts ?? []) as { question_id: string }[]).map((a) => [a.question_id, a]));
    return json({
      report,
      questions: questions.map((q, i) => ({ ...q, sources: shown[i], attempt: attemptBy.get(q.id) ?? null, key: keyBy.get(q.id) ?? null })),
    });
  };
  if (mock.status === "submitted") return await review(mock.report);
  if (mock.status !== "in_progress" || !mock.started_at || !mock.due_at) {
    throw new HttpError("This mock exam hasn't been started.", 409);
  }

  for (;;) {
    const held = await claimHandIn(userId, mock);
    const { claim } = held;
    mock = held.mock;
    if (claim === null) return await review(mock.report);
    const beat = setInterval(() => {
      writeClaimed(mock.id, claim, { report: { claim } })
        .catch((error) => console.warn("[polya-study] hand-in beat failed:", error.message));
    }, GRADING_BEAT_MS);
    try {
      const report = await gradeMock(userId, mock, claim, questions, rawAnswers);
      if (report instanceof Response) {
        await releaseHandIn(mock.id, claim);
        return report;
      }
      if (report) return await review(report);
    } catch (error) {
      await releaseHandIn(mock.id, claim);
      throw error;
    } finally {
      clearInterval(beat);
    }
    // Another request took over: its report is the one that counts.
    mock = await loadMock(userId, mock.id);
  }
}

type MockResult = { question_id: string; topic_id: string; topic_ids: string[] | null; score: number; all_correct: boolean };

async function savedResults(userId: string, mockId: string): Promise<MockResult[]> {
  const { data, error } = await service
    .from("polya_practice_attempts")
    .select("question_id, topic_id, topic_ids, score, all_correct")
    .eq("mock_id", mockId)
    .eq("user_id", userId);
  if (error) throw error;
  return data as MockResult[];
}

/** Saves the answers and the report. A Response when written work couldn't be graded, null when another request took over. */
async function gradeMock(
  userId: string,
  mock: MockRow,
  claim: string,
  questions: Awaited<ReturnType<typeof mockQuestions>>,
  rawAnswers: unknown,
) {
  let rows = await savedResults(userId, mock.id);

  if (rows.length === 0) {
    const answers = readMockAnswers(rawAnswers);
    const { data: keyRows } = await service
      .from("polya_practice_keys")
      .select("question_id, answers")
      .in("question_id", mock.question_ids)
      .eq("user_id", userId);
    const keyBy = new Map(((keyRows ?? []) as { question_id: string; answers: PartKey[] }[]).map((k) => [k.question_id, k.answers]));
    const graded = questions.map((q) => {
      const parsed = parseResponses(answers.get(q.id));
      const responses = parsed && parsed.length === q.parts.length && parsed.every((r, i) => r.kind === q.parts[i]!.kind)
        ? parsed
        : blankResponses(q.parts);
      return { question: q, keys: keyBy.get(q.id) ?? [], responses };
    });
    const written = await gradeWritten(
      userId,
      writtenWork(graded.map((g) => ({ stem: g.question.stem, parts: g.question.parts, keys: g.keys, responses: g.responses }))),
    );
    if (written instanceof Response) return written;

    const inserts = [];
    for (const [i, g] of graded.entries()) {
      const result = gradeAttempt(g.keys, g.responses, {
        written: written.get(i),
        blankIsWrong: true,
        questions: partQuestions(g.question.stem, g.question.parts),
      });
      const results: PartResult[] = result.ok ? result.grade.results : g.keys.map(() => ({ ok: true, correct: false }));
      const score = result.ok ? result.grade.score : 0;
      inserts.push({
        user_id: userId,
        question_id: g.question.id,
        exam_id: mock.exam_id,
        topic_id: g.question.topic_id,
        topic_ids: attemptTopicIds(g.question),
        mock_id: mock.id,
        responses: g.responses,
        results,
        score,
        all_correct: result.ok && result.grade.allCorrect,
      });
    }
    if (!(await writeClaimed(mock.id, claim, { report: { claim } }))) return null;
    const { error } = await service.from("polya_practice_attempts").insert(inserts);
    // Another hand-in saved its answers first: those are the ones that count.
    if (error && error.code !== "23505") throw error;
    rows = error ? await savedResults(userId, mock.id) : inserts;
  }

  const { data: topicRows } = await service.from("polya_study_topics").select("id, title").eq("exam_id", mock.exam_id).eq("user_id", userId);
  const report = buildMockReport({
    results: rows,
    topics: (topicRows ?? []) as { id: string; title: string }[],
    startedAt: mock.started_at!,
    dueAt: mock.due_at!,
    submittedAt: mock.submitted_at!,
  });
  if (!(await writeClaimed(mock.id, claim, { status: "submitted", score: report.score, report }))) return null;
  await trackServer(userId, "study_mock_submitted", mock.course_id, { score: report.score, questions: report.possible });
  return report;
}

// ---------------------------------------------------------------------------
// toggle_plan_item
// ---------------------------------------------------------------------------
async function togglePlanItem(userId: string, examId: string, itemId: unknown, done: unknown): Promise<Response> {
  if (typeof itemId !== "string" || !itemId || itemId.length > 64 || typeof done !== "boolean") {
    throw new HttpError("Missing or invalid plan item.", 400);
  }
  const plan = await changePlan(userId, examId, (saved) => {
    const item = saved?.days.flatMap((d) => d.items).find((i) => i.id === itemId);
    if (!saved || !item) throw new HttpError("That plan item isn't there any more.", 404);
    item.done = done;
    return saved;
  });
  return json({ plan });
}
