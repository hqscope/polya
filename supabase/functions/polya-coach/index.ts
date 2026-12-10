// polya-coach — the exam coach over SSE.
//
// One conversation per exam. Each turn the coach sees a picture of the exam
// (topics with their stage and recent accuracy, open mistakes, the plan, what's
// due for review, the course inventory) plus course evidence, and answers the
// student's message or what the student just did (opened the coach, answered a
// practice question, handed in a mock exam). It can call tools: search the
// course, show the inventory, put a practice question in front of the student,
// record a topic's stage, log a mistake, save the plan, suggest replies, set
// up a mock exam. Every tool runs here, after its input is checked
// (_shared/coach-tools.ts); a question's key is checked by fixed rules and
// never leaves the server.
//
// Flow: POST only -> body cap -> auth -> shape -> hourly window -> ownership of
// every id -> event dedupe -> daily cap -> budgets (all fail closed) -> load the
// exam -> retrieve -> stream up to COACH_MAX_CALLS model calls, running tools
// between them -> persist both rows -> done.
//
// SSE events: sources {sources, conversation_id, policy_mode} (first, and again
// after a course search; numbering only ever grows) · status {state} ·
// delta {text} · block {block} · error {error, code} · done {message_id, usage}.
import { corsHeaders, json } from "../_shared/cors.ts";
import { createUserClient, HttpError, requireAuthUser } from "../_shared/auth-user.ts";
import { service } from "../_shared/service.ts";
import { trackServer } from "../_shared/events.ts";
import { readJsonCapped } from "../_shared/read-json-capped.ts";
import { checkMessageWithPhotos, TUTOR_MESSAGE_MAX_CHARS } from "../_shared/tutor-limits.ts";
import { claimRateLimit, rateLimitedResponse, withinDailyCap } from "../_shared/rate-limit.ts";
import {
  CHAT_PHOTOS_DAILY_BUCKET,
  CHAT_PHOTOS_DAILY_LIMIT,
  CHAT_PHOTOS_LIMIT_MESSAGE,
  COACH_DAILY_BUCKET,
  COACH_DAILY_LIMIT,
  COACH_HOURLY_BUCKET,
  COACH_HOURLY_LIMIT,
  COACH_MAX_BODY_BYTES,
  COACH_MOCK_DAILY_BUCKET,
  COACH_MOCK_DAILY_LIMIT,
  HOUR_SECONDS,
} from "../_shared/polya-rate-limits.ts";
import {
  aiBusyResponse,
  AI_BUSY_MESSAGE,
  claimAiBudget,
  estimateEmbeddingUnits,
  estimateModelUnits,
} from "../_shared/ai-budget.ts";
import { retrieve } from "../_shared/retrieval.ts";
import {
  CHAT_IMAGE_INPUT_CHARS,
  CHAT_IMAGES_MAX,
  historyText,
  PHOTOS_NEED_ACCOUNT_MESSAGE,
  messageWithPhotos,
  parseChatImages,
  searchText,
} from "../_shared/chat-images.ts";
import { loadTurnPhotos, signChatPhotos, type TurnPhotos } from "../_shared/chat-photos.ts";
import {
  PHOTO_SEARCH_MAX_TOKENS,
  PHOTO_SEARCH_MODEL,
  photoSearchInputChars,
  transcribePhotosForSearch,
} from "../_shared/image-query.ts";
import { buildSources, evidenceBlock, type EvidenceSource, type PolicyMode } from "../_shared/prompts.ts";
import { historyFetchLimit, historyWindowSize, withHistoryBreakpoint } from "../_shared/history-cache.ts";
import { addUsage, ZERO_USAGE, type StreamUsage } from "../_shared/anthropic-stream.ts";
import { modelChain, providerFor, teachingConfig } from "../_shared/teaching-model.ts";
import { createTeachingClient, shouldFallBack, type CallOutcome, type TeachingClient } from "../_shared/teaching-client.ts";
import type { TeachingMessage } from "../_shared/gemini-stream.ts";
import { visualNote, VisualTurn, type VisualOut } from "../_shared/visual-turn.ts";
import { COACH_TOOLS, decideNext, TOOL_KIND, validateToolInput, type ToolContext, type ToolInput, type ToolName } from "../_shared/coach-tools.ts";
import {
  attemptEventText,
  buildCoachSystemBlocks,
  buildCoachUserTurn,
  examStateBlock,
  flattenHistory,
  mockEventText,
  OPEN_EVENT_TEXT,
  type StateTopic,
} from "../_shared/coach-prompts.ts";
import {
  asPlan,
  blockSummary,
  eventContent,
  type CoachBlock,
  type CoachSegment,
  type EventMeta,
  type StudyPlan,
} from "../_shared/coach-blocks.ts";
import {
  canMarkExamReady,
  dueReviews,
  errorStatus,
  stagesByTopic,
  type ProgressAttempt,
} from "../_shared/study-progress.ts";
import { buildInventory, inventorySummary, type InventorySource } from "../_shared/study-inventory.ts";
import type { PartKey, PartResponse, PartResult } from "../_shared/study-grade.ts";
import type { PublicPart } from "../_shared/study-questions.ts";
import type { MockReport } from "../_shared/study-mock.ts";

// The teaching model (teaching-model.ts): claude-sonnet-5 unless
// POLYA_TEACHING_MODEL picks gemini-4-neon. Both have rows in ai-budget.ts
// MODEL_PRICES (a file that must stay byte-identical across three repos), so
// budget estimates are exact.
const env = (name: string) =>
  (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env.get(name);
const TEACHING = teachingConfig(env);
if (TEACHING.unknownModel) {
  console.warn(`[polya-coach] POLYA_TEACHING_MODEL "${TEACHING.unknownModel}" isn't a teaching model; using ${TEACHING.model}`);
}
const COACH_MAX_TOKENS = 8_000; // thinking counts against it
const COACH_EFFORT = "medium"; // pinned: changing it would invalidate the cache (Gemini: the same thinking level)
const COACH_MAX_CALLS = 3;
const COACH_MAX_SEARCHES = 2;
// The newest 12 to 17 stored rows: the window's start moves in steps so the
// cached history prefix survives between turns (history-cache.ts).
const HISTORY_ROWS = 12;
// The edge function's wall clock is 150 s (Free plan). Leave room to persist.
const TURN_DEADLINE_MS = 110_000;
const CALL_TIMEOUT_MS = 85_000;
const MIN_CALL_MS = 20_000;
const ANTHROPIC_KEY = env("ANTHROPIC_API_KEY") ?? "";
const GEMINI_KEY = env("GEMINI_API_KEY") ?? "";

const UNAVAILABLE = "Polya couldn't answer just now. Please try again in a moment.";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type CoachEvent =
  | { kind: "open" }
  | { kind: "attempt"; attempt_id: string }
  | { kind: "mock_submitted"; mock_id: string };

interface CoachBody {
  exam_id?: unknown;
  conversation_id?: unknown;
  client_today?: unknown;
  message?: unknown;
  event?: unknown;
  // Paths of photos the student attached (`<uid>/chat/<uuid>.jpg`); checked by parseChatImages.
  images?: unknown;
}

interface ExamRow {
  id: string;
  course_id: string;
  title: string;
  exam_date: string | null;
  scope_note: string | null;
  examples_note: string | null;
  plan: unknown;
}

interface TopicRow {
  id: string;
  position: number;
  title: string;
  summary: string | null;
  key_formulas: string[];
  stage: string | null;
}

interface AttemptRow extends ProgressAttempt {
  id: string;
}

const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);

function readEvent(raw: unknown): CoachEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (e.kind === "open") return { kind: "open" };
  if (e.kind === "attempt" && isUuid(e.attempt_id)) return { kind: "attempt", attempt_id: e.attempt_id };
  if (e.kind === "mock_submitted" && isUuid(e.mock_id)) return { kind: "mock_submitted", mock_id: e.mock_id };
  return null;
}

/** The student's calendar date if it's within a day of UTC's (time zones), else UTC's. */
function studentToday(raw: unknown, now = new Date()): string {
  const utc = now.toISOString().slice(0, 10);
  if (typeof raw !== "string" || !DATE_RE.test(raw)) return utc;
  const diff = Math.abs(Date.parse(`${raw}T00:00:00Z`) - Date.parse(`${utc}T00:00:00Z`));
  return diff <= 86_400_000 ? raw : utc;
}

function httpErrorResponse(error: HttpError): Response {
  const code = error.status === 401
    ? "unauthorized"
    : error.status === 404
    ? "not_found"
    : error.status === 409
    ? "conflict"
    : error.status === 413
    ? "too_long"
    : "bad_request";
  return json({ error: error.message, code }, error.status);
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);

  const parsed = await readJsonCapped<CoachBody>(request, COACH_MAX_BODY_BYTES);
  if (!parsed.ok) {
    return parsed.status === 413
      ? json({ error: "That message is too long.", code: "too_long" }, 413)
      : json({ error: "Something went wrong sending that. Please try again.", code: "bad_request" }, 400);
  }
  const body = parsed.value;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Something went wrong sending that. Please try again.", code: "bad_request" }, 400);
  }

  try {
    const user = await requireAuthUser(request);
    return await handleTurn(request, user.id, body, user.isAnonymous);
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 401) return json({ error: "Please sign in again.", code: "unauthorized" }, 401);
      return httpErrorResponse(error);
    }
    console.error("[polya-coach] error:", error);
    return json({ error: UNAVAILABLE, code: "internal" }, 500);
  }
});

async function handleTurn(request: Request, userId: string, body: CoachBody, isAnonymous: boolean): Promise<Response> {
  // --- shape -------------------------------------------------------------------
  if (!isUuid(body.exam_id)) throw new HttpError("Missing or invalid exam.", 400);
  if (body.conversation_id !== undefined && body.conversation_id !== null && !isUuid(body.conversation_id)) {
    throw new HttpError("Missing or invalid conversation.", 400);
  }
  const event = body.event === undefined || body.event === null ? null : readEvent(body.event);
  if (body.event !== undefined && body.event !== null && !event) throw new HttpError("That action isn't recognized.", 400);
  const photoCheck = parseChatImages(userId, body.images);
  if (!photoCheck.ok) {
    throw new HttpError(
      photoCheck.reason === "too_many"
        ? `You can add up to ${CHAT_IMAGES_MAX} photos to a message.`
        : "That photo isn't available. Try adding it again.",
      400,
    );
  }
  const photoPaths = photoCheck.paths;
  if (photoPaths.length > 0 && isAnonymous) throw new HttpError(PHOTOS_NEED_ACCOUNT_MESSAGE, 401);
  let message: string | null = null;
  if (!event) {
    const check = checkMessageWithPhotos(body.message, photoPaths.length);
    if (check === "missing") throw new HttpError("Missing message.", 400);
    if (check === "too_long") {
      throw new HttpError(`That message is too long. Please keep it under ${TUTOR_MESSAGE_MAX_CHARS.toLocaleString("en-US")} characters.`, 413);
    }
    message = typeof body.message === "string" ? body.message.trim() : "";
  } else if ((body.message !== undefined && body.message !== null) || photoPaths.length > 0) {
    throw new HttpError("Send a message or an action, not both.", 400);
  }
  const today = studentToday(body.client_today);

  // --- hourly window (keyed on the user alone, so it runs before any lookup) --
  if (!(await claimRateLimit(service, `user:${userId}`, COACH_HOURLY_BUCKET, COACH_HOURLY_LIMIT, HOUR_SECONDS))) {
    return rateLimitedResponse({
      message: "You're going quickly. Take a short break and try again in a little while.",
      headers: corsHeaders,
    });
  }

  // --- ownership ---------------------------------------------------------------
  const { data: examData } = await service
    .from("polya_exams")
    .select("id, course_id, title, exam_date, scope_note, examples_note, plan")
    .eq("id", body.exam_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!examData) throw new HttpError("That exam isn't available.", 404);
  const exam = examData as ExamRow;

  let conversationId: string | null = null;
  if (isUuid(body.conversation_id)) {
    const { data } = await service
      .from("polya_conversations")
      .select("id, exam_id")
      .eq("id", body.conversation_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!data || data.exam_id !== exam.id) throw new HttpError("That conversation isn't available.", 404);
    conversationId = data.id as string;
  } else {
    const { data } = await service
      .from("polya_conversations")
      .select("id")
      .eq("exam_id", exam.id)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    conversationId = (data?.id as string | undefined) ?? null;
  }

  const target = await loadEventTarget(userId, exam, event, conversationId);

  // This message's photos must all be there before anything is counted.
  const signedPhotos = await signChatPhotos(photoPaths);
  if (!signedPhotos) throw new HttpError("That photo isn't available. Try adding it again.", 400);

  // --- daily cap, then budgets (all fail closed) -------------------------------
  if (!(await withinDailyCap(service, userId, COACH_DAILY_BUCKET, COACH_DAILY_LIMIT))) {
    return rateLimitedResponse({ message: "You've reached today's coaching limit. It resets tomorrow.", headers: corsHeaders });
  }
  // Photos have their own daily cap, shared with the tutor.
  if (
    photoPaths.length > 0 &&
    !(await withinDailyCap(service, userId, CHAT_PHOTOS_DAILY_BUCKET, CHAT_PHOTOS_DAILY_LIMIT, photoPaths.length))
  ) {
    return rateLimitedResponse({ message: CHAT_PHOTOS_LIMIT_MESSAGE, headers: corsHeaders });
  }

  const context = await loadContext(userId, exam, conversationId, today, target);
  // A typed message also sees the photos from the student's previous photo
  // message while the conversation is still on them; an action never does.
  let photos: TurnPhotos = { current: [], earlier: [], blocks: [] };
  // Earlier photos come from the newest HISTORY_ROWS rows, as before the stepped window.
  if (!event) photos = (await loadTurnPhotos(userId, photoPaths, context.recentRows.slice(0, HISTORY_ROWS), signedPhotos)) ?? photos;
  const photoChars = (photos.current.length + photos.earlier.length) * CHAT_IMAGE_INPUT_CHARS;

  // What this message's photos say, for the course search only (the coach
  // reads the photos themselves). Charged up front like every model call.
  let transcript = "";
  if (photos.current.length > 0) {
    const units = estimateModelUnits(PHOTO_SEARCH_MODEL, photoSearchInputChars(photos.current.length), PHOTO_SEARCH_MAX_TOKENS);
    if ((await claimAiBudget(service, "anthropic", userId, units)) !== "ok") return aiBusyResponse({ headers: corsHeaders });
    transcript = await transcribePhotosForSearch(photos.current);
  }
  const retrievalQuery = (
    (message !== null ? searchText(message, transcript) : "") || target.query || exam.title
  ).slice(0, 1_500);
  if ((await claimAiBudget(service, "gemini", userId, estimateEmbeddingUnits(retrievalQuery.length))) !== "ok") {
    return aiBusyResponse({ headers: corsHeaders });
  }
  const userClient = createUserClient(request);
  const excludeRoles = context.mode === "practice" ? ["solution_key"] : [];
  const units = await retrieve(userClient, exam.course_id, retrievalQuery, excludeRoles);
  const sources: EvidenceSource[] = buildSources(units);

  const systemBlocks = buildCoachSystemBlocks(context.courseName, context.mode, context.studyNote, {
    visuals: TEACHING.visuals ? { allowHtml: TEACHING.visualsHtml } : null,
  });
  const userTurn = buildCoachUserTurn({
    examState: context.examState,
    evidence: evidenceBlock(sources, units),
    message: message !== null ? messageWithPhotos(message, photos.current.length, photos.earlier.length) : undefined,
    eventText: target.eventText ?? undefined,
  });
  // Breakpoints: the system policy block, the end of the stored history (read
  // by the next turn), and this turn's user message (read by this turn's
  // later calls). Three of the four allowed; no tool definition carries one.
  const messages: TeachingMessage[] = [
    ...withHistoryBreakpoint(context.history),
    {
      role: "user",
      content: [...photos.blocks, { type: "text" as const, text: userTurn, cache_control: { type: "ephemeral" as const } }],
    },
  ];
  const newClient = (model: string) =>
    createTeachingClient({
      model,
      system: systemBlocks,
      messages,
      tools: COACH_TOOLS,
      maxTokens: COACH_MAX_TOKENS,
      effort: COACH_EFFORT,
      lastCallNote: LAST_CALL_NOTE,
      anthropic: { apiKey: ANTHROPIC_KEY },
      geminiKey: GEMINI_KEY,
    });
  const firstClient = newClient(TEACHING.model);
  if ((await claimModelBudget(userId, firstClient, {}, photoChars)) !== "ok") return aiBusyResponse({ headers: corsHeaders });

  if (!conversationId) {
    const { data, error } = await service
      .from("polya_conversations")
      .insert({ user_id: userId, course_id: exam.course_id, exam_id: exam.id, title: exam.title.slice(0, 60) })
      .select("id")
      .single();
    if (error || !data) throw new Error(`conversation create failed: ${error?.message}`);
    conversationId = data.id as string;
  }

  return streamTurn({
    userId,
    exam,
    conversationId,
    today,
    mode: context.mode,
    client: firstClient,
    newClient,
    sources,
    excludeRoles,
    userClient,
    context,
    studentMessage: message,
    photoPaths,
    photoChars,
    eventMeta: target.meta,
    eventIds: target.ids,
  });
}

// ---------------------------------------------------------------------------
// What the student just did: ownership, dedupe, and how to describe it.
// ---------------------------------------------------------------------------
interface EventTarget {
  meta: EventMeta | null;
  eventText: string | null;
  query: string | null;
  ids: { questionId: string | null; attemptId: string | null };
  /** Attempt events: the topics the question covered, by id. */
  topicIds: string[];
  hiddenTopic: boolean;
  attempt?: {
    stem: string;
    parts: PublicPart[];
    keys: PartKey[];
    responses: PartResponse[];
    results: PartResult[];
    explanation: string;
  };
  mock?: { title: string; minutes: number; report: MockReport };
}

const NO_TARGET: EventTarget = { meta: null, eventText: null, query: null, ids: { questionId: null, attemptId: null }, topicIds: [], hiddenTopic: false };

async function alreadyDiscussed(conversationId: string | null, key: string, id: string): Promise<boolean> {
  if (!conversationId) return false;
  const { data } = await service
    .from("polya_messages")
    .select("id")
    .eq("conversation_id", conversationId)
    .eq(`meta->>${key}`, id)
    .limit(1);
  return (data ?? []).length > 0;
}

async function loadEventTarget(
  userId: string,
  exam: ExamRow,
  event: CoachEvent | null,
  conversationId: string | null,
): Promise<EventTarget> {
  if (!event) return NO_TARGET;
  if (event.kind === "open") {
    if (conversationId) {
      const { count } = await service
        .from("polya_messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conversationId);
      if ((count ?? 0) > 0) throw new HttpError("This exam's coach is already open.", 409);
    }
    return { ...NO_TARGET, meta: { kind: "open" }, eventText: OPEN_EVENT_TEXT };
  }

  if (event.kind === "attempt") {
    const { data: attempt } = await service
      .from("polya_practice_attempts")
      .select("id, question_id, exam_id, responses, results, score, all_correct, mock_id")
      .eq("id", event.attempt_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!attempt || attempt.exam_id !== exam.id || attempt.mock_id) throw new HttpError("That answer isn't available.", 404);
    if (await alreadyDiscussed(conversationId, "attempt_id", attempt.id as string)) {
      throw new HttpError("Polya already went over that answer.", 409);
    }
    const [{ data: question }, { data: key }] = await Promise.all([
      service
        .from("polya_practice_questions")
        .select("id, stem, parts, topic_id, topic_ids, hide_topic")
        .eq("id", attempt.question_id)
        .eq("user_id", userId)
        .maybeSingle(),
      service
        .from("polya_practice_keys")
        .select("answers, explanation")
        .eq("question_id", attempt.question_id)
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    if (!question || !key) throw new HttpError("That answer isn't available.", 404);
    const parts = question.parts as PublicPart[];
    const results = attempt.results as PartResult[];
    const right = results.filter((r) => r.ok && r.correct).length;
    const meta: EventMeta = {
      kind: "attempt",
      attempt_id: attempt.id as string,
      question_id: question.id as string,
      right,
      total: parts.length,
    };
    if (parts.some((p) => p.kind === "free_response")) {
      meta.possible = parts.reduce((sum, p) => sum + (p.kind === "free_response" ? p.points : 1), 0);
      meta.earned = results.reduce(
        (sum, r) => sum + (!r.ok ? 0 : typeof r.awarded === "number" ? r.awarded : r.correct ? 1 : 0),
        0,
      );
    }
    const topicIds = (question.topic_ids as string[] | null)?.length ? (question.topic_ids as string[]) : [question.topic_id as string];
    return {
      meta,
      eventText: null, // built once topic numbers are known (loadContext)
      query: question.stem as string,
      ids: { questionId: question.id as string, attemptId: attempt.id as string },
      topicIds,
      hiddenTopic: question.hide_topic === true,
      attempt: {
        stem: question.stem as string,
        parts,
        keys: key.answers as PartKey[],
        responses: attempt.responses as PartResponse[],
        results,
        explanation: key.explanation as string,
      },
    };
  }

  const { data: mock } = await service
    .from("polya_mock_exams")
    .select("id, exam_id, title, minutes, status, report")
    .eq("id", event.mock_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!mock || mock.exam_id !== exam.id || mock.status !== "submitted" || !mock.report) {
    throw new HttpError("That mock exam isn't available.", 404);
  }
  if (await alreadyDiscussed(conversationId, "mock_id", mock.id as string)) {
    throw new HttpError("Polya already went over that mock exam.", 409);
  }
  const report = mock.report as MockReport;
  return {
    ...NO_TARGET,
    meta: { kind: "mock_submitted", mock_id: mock.id as string, title: mock.title as string, pct: Math.round(report.score * 100) },
    query: report.per_topic.slice(0, 3).map((t) => t.title).join(" "),
    mock: { title: mock.title as string, minutes: mock.minutes as number, report },
  };
}

// ---------------------------------------------------------------------------
// The exam picture.
// ---------------------------------------------------------------------------
interface CoachContext {
  courseName: string;
  mode: PolicyMode;
  studyNote: string | null;
  topics: TopicRow[];
  topicNumber: Map<string, number>;
  attempts: AttemptRow[];
  plan: StudyPlan | null;
  inventory: ReturnType<typeof buildInventory>;
  examState: string;
  history: { role: "user" | "assistant"; content: string }[];
  /** The conversation's latest stored rows, newest first (for earlier photos). */
  recentRows: { role: string; content: string; meta: unknown }[];
  progressReady: (topicId: string) => boolean;
}

async function loadContext(
  userId: string,
  exam: ExamRow,
  conversationId: string | null,
  today: string,
  target: EventTarget,
): Promise<CoachContext> {
  const [course, policy, topics, attempts, errors, mocks, sources, marks, historyRows] = await Promise.all([
    service.from("polya_courses").select("name").eq("id", exam.course_id).eq("user_id", userId).maybeSingle(),
    service.from("polya_course_policies").select("mode, instructor_note").eq("course_id", exam.course_id).eq("user_id", userId).maybeSingle(),
    service
      .from("polya_study_topics")
      .select("id, position, title, summary, key_formulas, stage")
      .eq("exam_id", exam.id)
      .eq("user_id", userId)
      .order("position", { ascending: true }),
    service
      .from("polya_practice_attempts")
      .select("id, question_id, topic_id, topic_ids, score, all_correct, created_at")
      .eq("exam_id", exam.id)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      // Same rows as the exam page, so the exam-ready gate matches what the student sees.
      .limit(2_000),
    service
      .from("polya_study_errors")
      .select("id, topic_id, what, why, fix, created_at")
      .eq("exam_id", exam.id)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(30),
    service
      .from("polya_mock_exams")
      .select("title, status, score")
      .eq("exam_id", exam.id)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(3),
    service
      .from("polya_sources")
      .select("id, title, status, origin, source_kind, content_role, module_name, folder_path")
      .eq("course_id", exam.course_id)
      .eq("user_id", userId)
      .limit(500),
    service.from("polya_exam_sources").select("kind, source_id, source:polya_sources(title)").eq("exam_id", exam.id).eq("user_id", userId),
    conversationId
      ? service
        .from("polya_messages")
        .select("role, content, meta", { count: "exact" })
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(historyFetchLimit(HISTORY_ROWS))
      : Promise.resolve({ data: [], count: 0 }),
  ]);

  const topicRows = (topics.data ?? []) as TopicRow[];
  const attemptRows = (attempts.data ?? []) as AttemptRow[];
  const now = Date.now();
  const stages = stagesByTopic(topicRows, attemptRows, now);
  const topicNumber = new Map(topicRows.map((t, i) => [t.id, i + 1]));
  const numberOf = (id: string | null) => (id ? topicNumber.get(id) ?? null : null);

  const markRows = (marks.data ?? []) as unknown as { kind: string; source_id: string; source: { title: string } | null }[];
  const inventory = buildInventory((sources.data ?? []) as InventorySource[], markRows);
  const openErrors = errorStatus((errors.data ?? []) as { id: string; topic_id: string | null; what: string; why: string; fix: string; created_at: string }[], attemptRows)
    .filter((e) => !e.fixed)
    .slice(0, 10);
  const due = dueReviews({ topics: topicRows, attempts: attemptRows, now });
  let dueQuestions: { stem: string; topicN: number | null }[] = [];
  if (due.questionIds.length > 0) {
    const { data } = await service
      .from("polya_practice_questions")
      .select("id, stem, topic_id")
      .in("id", due.questionIds)
      .eq("user_id", userId);
    dueQuestions = ((data ?? []) as { stem: string; topic_id: string }[]).map((q) => ({ stem: q.stem, topicN: numberOf(q.topic_id) }));
  }
  const plan = asPlan(exam.plan);

  const stateTopics: StateTopic[] = topicRows.map((t, i) => {
    const info = stages.get(t.id)!;
    return {
      n: i + 1,
      title: t.title,
      summary: t.summary,
      key_formulas: t.key_formulas ?? [],
      stage: info.stage,
      accuracy: info.progress.accuracy,
      attempts: info.progress.attempts,
      firstTries: info.progress.firstTries,
      lastAttemptAt: info.lastAttemptAt,
    };
  });
  const examState = examStateBlock({
    exam: { title: exam.title, examDate: exam.exam_date, scopeNote: exam.scope_note, examplesNote: exam.examples_note },
    today,
    topics: stateTopics,
    openErrors: openErrors.map((e, i) => ({ n: i + 1, topicN: numberOf(e.topic_id), what: e.what, why: e.why, fix: e.fix })),
    plan,
    due: { topicNs: due.topicIds.map((id) => topicNumber.get(id)!).filter(Boolean), questions: dueQuestions },
    mocks: ((mocks.data ?? []) as { title: string; status: string; score: number | null }[]),
    inventory: inventorySummary(inventory),
    markedFiles: {
      formulaSheets: markRows.filter((m) => m.kind === "formula_sheet").map((m) => m.source?.title ?? "").filter(Boolean),
      pastExams: markRows.filter((m) => m.kind === "past_exam").map((m) => m.source?.title ?? "").filter(Boolean),
    },
  });

  // Event text needs topic numbers, which exist only now.
  if (target.attempt) {
    target.eventText = attemptEventText({
      ...target.attempt,
      topicNs: target.topicIds.map((id) => topicNumber.get(id)).filter((n): n is number => typeof n === "number"),
      hiddenTopic: target.hiddenTopic,
    });
  } else if (target.mock) {
    const { report } = target.mock;
    target.eventText = mockEventText({
      title: target.mock.title,
      minutes: target.mock.minutes,
      minutesUsed: report.minutes_used,
      overtimeSeconds: report.overtime_seconds,
      score: report.score,
      perTopic: report.per_topic.map((t) => ({ topicN: numberOf(t.topic_id), title: t.title, earned: t.earned, possible: t.possible })),
      missed: await missedDetails(userId, report.missed.slice(0, 6), numberOf),
    });
  }

  // The stepped window (history-cache.ts); without a count, the newest HISTORY_ROWS rows.
  const historyCount = (historyRows as { count?: number | null }).count;
  const historyData = (((historyRows as { data: unknown }).data ?? []) as { role: string; content: string; meta: unknown }[])
    .slice(0, typeof historyCount === "number" ? historyWindowSize(historyCount, HISTORY_ROWS) : HISTORY_ROWS);
  const mode = ((policy.data as { mode?: string } | null)?.mode ?? "guided") as PolicyMode;
  return {
    courseName: ((course.data as { name?: string } | null)?.name) ?? "your course",
    mode,
    studyNote: (policy.data as { instructor_note?: string | null } | null)?.instructor_note ?? null,
    topics: topicRows,
    topicNumber,
    attempts: attemptRows,
    plan,
    inventory,
    examState,
    history: flattenHistory(
      [...historyData].reverse().map((row) => ({
        role: row.role,
        content: row.role === "user" ? historyText(row.content, row.meta) : row.content,
      })),
    ),
    recentRows: historyData,
    progressReady: (topicId) => {
      const info = stages.get(topicId);
      return info ? canMarkExamReady(info.progress) : false;
    },
  };
}

/** For a handed-in mock: what the student answered on each missed question, against the key. */
async function missedDetails(
  userId: string,
  questionIds: readonly string[],
  numberOf: (id: string | null) => number | null,
): Promise<{ stem: string; topicN: number | null; detail: string }[]> {
  if (questionIds.length === 0) return [];
  const [{ data: questions }, { data: keys }, { data: attempts }] = await Promise.all([
    service.from("polya_practice_questions").select("id, stem, parts, topic_id").in("id", questionIds as string[]).eq("user_id", userId),
    service.from("polya_practice_keys").select("question_id, answers").in("question_id", questionIds as string[]).eq("user_id", userId),
    service
      .from("polya_practice_attempts")
      .select("question_id, responses, results")
      .in("question_id", questionIds as string[])
      .eq("user_id", userId)
      .not("mock_id", "is", null),
  ]);
  const keyBy = new Map(((keys ?? []) as { question_id: string; answers: PartKey[] }[]).map((k) => [k.question_id, k.answers]));
  const attemptBy = new Map(((attempts ?? []) as { question_id: string; responses: PartResponse[]; results: PartResult[] }[]).map((a) => [a.question_id, a]));
  return ((questions ?? []) as { id: string; stem: string; parts: PublicPart[]; topic_id: string }[]).map((q) => {
    const keysFor = keyBy.get(q.id) ?? [];
    const attempt = attemptBy.get(q.id);
    const detail = q.parts
      .map((part, i) => {
        const result = attempt?.results[i];
        if (result?.ok && result.correct) return null;
        const key = keysFor[i];
        const response = attempt?.responses[i];
        const answered = !response
          ? "blank"
          : response.kind === "numeric"
          ? response.answer || "blank"
          : response.kind === "mc"
          ? (response.choice >= 0 ? "ABCDEF"[response.choice] : "blank")
          : response.kind === "select_all"
          ? response.choices.map((c) => "ABCDEF"[c]).join(", ") || "none"
          : response.text.slice(0, 300) || "blank";
        const expected = !key
          ? "?"
          : key.kind === "numeric"
          ? key.expr
          : key.kind === "mc"
          ? "ABCDEF"[key.correct]
          : key.kind === "select_all"
          ? key.correct.map((c) => "ABCDEF"[c]).join(", ") || "none"
          : `rubric: ${key.rubric.join("; ")}`;
        const points = result?.ok && typeof result.awarded === "number" ? ` (${result.awarded}/${result.points} points)` : "";
        return `Part ${i + 1}: answered ${answered}; key ${expected}${points}`;
      })
      .filter(Boolean)
      .join(" | ");
    return { stem: q.stem, topicN: numberOf(q.topic_id), detail };
  });
}

// ---------------------------------------------------------------------------
// Model calls.
// ---------------------------------------------------------------------------
// Every call of a turn sends tool_choice "auto": a different tool_choice on
// the last call would drop the messages cache the earlier calls wrote. The
// last call has no next call to read a tool result, so it carries a note not
// to call tools (teaching-client.ts adds it after the latest tool results,
// leaving the cached prefix untouched), and streamTurn ignores any it calls
// anyway; only if it then wrote no text is it asked again with `toolsOff`
// (tool_choice "none").
const LAST_CALL_NOTE =
  "This is the last step of this turn. Reply to the student in text now, using what you have; don't call any tools.";

// Photos go to the model as links, so their size isn't in the JSON: `photoChars`
// adds what they really cost. A Gemini call is charged to the Gemini budget.
async function claimModelBudget(
  userId: string,
  client: TeachingClient,
  options: { last?: boolean; toolsOff?: boolean },
  photoChars = 0,
) {
  const inputChars = client.requestChars(options) + photoChars;
  return await claimAiBudget(
    service,
    providerFor(client.model),
    userId,
    estimateModelUnits(client.model, inputChars, COACH_MAX_TOKENS),
  );
}

interface TurnArgs {
  userId: string;
  exam: ExamRow;
  conversationId: string;
  today: string;
  mode: PolicyMode;
  /** The first call's client (its budget is already claimed). */
  client: TeachingClient;
  /** A fresh client on another model, for a turn that falls back before anything happened. */
  newClient: (model: string) => TeachingClient;
  sources: EvidenceSource[];
  excludeRoles: string[];
  userClient: ReturnType<typeof createUserClient>;
  context: CoachContext;
  studentMessage: string | null;
  photoPaths: string[];
  /** What this turn's photos add to every model call's input, for the budget. */
  photoChars: number;
  eventMeta: EventMeta | null;
  eventIds: { questionId: string | null; attemptId: string | null };
}

function streamTurn(args: TurnArgs): Response {
  const encoder = new TextEncoder();
  let open = true;

  const stream = new ReadableStream({
    async start(controller) {
      // The student may close the page mid-turn; keep working so the turn (and
      // any question already written) is still saved.
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          open = false;
        }
      };

      const started = Date.now();
      const sources = [...args.sources];
      const segments: CoachSegment[] = [];
      const toolsUsed: string[] = [];
      let usage: StreamUsage = ZERO_USAGE;
      let searches = 0;
      let calls = 0;
      let failure: { error: string; code: string } | null = null;
      let newTextBlock = false;

      const pushText = (text: string) => {
        if (!text) return;
        const last = segments[segments.length - 1];
        if (last?.type === "text") {
          const joined = newTextBlock && last.text && !/\s$/.test(last.text) ? `\n\n${text}` : text;
          last.text += joined;
          send("delta", { text: joined });
        } else {
          segments.push({ type: "text", text });
          send("delta", { text });
        }
        newTextBlock = false;
      };
      const pushBlock = (block: CoachBlock) => {
        segments.push({ type: "block", block });
        send("block", { block });
      };

      send("sources", { sources, conversation_id: args.conversationId, policy_mode: args.mode });

      const toolCtx = (): ToolContext => ({
        topics: args.context.topics.map((t, i) => ({ n: i + 1, id: t.id, title: t.title })),
        today: args.today,
        examDate: args.exam.exam_date,
        sourceCount: sources.length,
        canMarkExamReady: args.context.progressReady,
        newId: () => crypto.randomUUID(),
      });

      // Text goes through the visuals splitter: a checked visual becomes a
      // segment where it appeared; a failed one leaves only the text.
      const visuals = new VisualTurn(TEACHING.visuals, {
        mode: args.mode,
        sourceCount: sources.length,
        allowHtml: TEACHING.visualsHtml,
      });
      const sendVisual = (outs: VisualOut[]) => {
        for (const out of outs) {
          if (out.type === "text") pushText(out.text);
          else if (out.type === "visual_pending") send("visual_pending", { index: out.index });
          else if (out.type === "visual") {
            segments.push({ type: "visual", index: out.index, spec: out.spec });
            send("visual", { index: out.index, spec: out.spec });
          } else send("visual_error", { index: out.index });
        }
      };

      // A turn falls back to Claude only while nothing has happened in it:
      // no text or visual shown and no tool run. Afterwards a failure ends the
      // turn, because starting over would repeat what the tools already did.
      const chain = modelChain(args.client.model);
      let chainAt = 0;
      let client = args.client;
      let answeredBy = client.model;
      const untouched = () => segments.length === 0 && toolsUsed.length === 0 && !visuals.shown;

      // Set once the last call came back with no text: it is asked once more
      // with tool_choice "none".
      let lastWithoutTools = false;
      try {
        for (let callIndex = 0; callIndex < COACH_MAX_CALLS; callIndex++) {
          const elapsed = Date.now() - started;
          if (callIndex > 0 && TURN_DEADLINE_MS - elapsed < MIN_CALL_MS) break;
          const last = callIndex === COACH_MAX_CALLS - 1;
          const options = { last, toolsOff: lastWithoutTools };
          if (callIndex > 0 && (await claimModelBudget(args.userId, client, options, args.photoChars)) !== "ok") {
            failure = { error: AI_BUSY_MESSAGE, code: "busy" };
            break;
          }

          const abort = new AbortController();
          const timer = setTimeout(() => abort.abort(), Math.min(CALL_TIMEOUT_MS, TURN_DEADLINE_MS - elapsed));
          calls++;
          newTextBlock = callIndex > 0;
          let result: CallOutcome | "threw";
          try {
            result = await client.call({ ...options, signal: abort.signal }, (out) => {
              if (out.text) sendVisual(visuals.push(out.text));
              // The last call's tools never run, so it shows no tool status.
              if (out.toolStarted && !last) {
                send("status", { state: out.toolStarted === "ask_question" ? "writing_question" : out.toolStarted === "search_course" ? "searching" : "working" });
              }
            });
          } catch (error) {
            const timedOut = abort.signal.aborted;
            console.error(`[polya-coach] ${client.model} call ${callIndex + 1} failed${timedOut ? " (timeout)" : ""}:`, error);
            if (timedOut) {
              failure = { error: "That took longer than expected. Please try again.", code: "slow" };
              break;
            }
            result = "threw";
          } finally {
            clearTimeout(timer);
          }

          const hasNext = chainAt + 1 < chain.length;
          if (shouldFallBack(result, !untouched(), hasNext)) {
            const next = chain[++chainAt];
            const reason = result === "threw" ? "stream error" : !result.ok ? `HTTP ${result.status}` : result.blocked ?? result.error;
            console.warn(`[polya-coach] ${client.model} didn't answer (${reason}); retrying the turn on ${next}`);
            client = args.newClient(next);
            if ((await claimModelBudget(args.userId, client, {}, args.photoChars)) !== "ok") {
              failure = { error: AI_BUSY_MESSAGE, code: "busy" };
              break;
            }
            answeredBy = next;
            callIndex = -1;
            lastWithoutTools = false;
            continue;
          }
          if (result === "threw") {
            failure = { error: UNAVAILABLE, code: "unavailable" };
            break;
          }
          if (!result.ok) {
            console.error(`[polya-coach] ${client.model} error:`, result.status, result.detail);
            const busy = result.status === 529 || result.status === 429;
            failure = { error: busy ? AI_BUSY_MESSAGE : UNAVAILABLE, code: busy ? "busy" : "unavailable" };
            break;
          }
          usage = addUsage(usage, result.usage);
          if (result.blocked) {
            failure = { error: "Polya couldn't help with that one. Try asking it a different way.", code: "declined" };
            break;
          }
          if (result.error) {
            console.error(`[polya-coach] ${client.model} stream error:`, result.error);
            failure = { error: UNAVAILABLE, code: "unavailable" };
            break;
          }
          // The last call never runs tools: there is no next call to read
          // their results. A reply with no text is asked once more with tools
          // off (the student must get an answer); otherwise the turn ends here.
          if (last) {
            if (!result.wroteText && !lastWithoutTools) {
              if (result.toolUses.length > 0) console.warn("[polya-coach] last call wrote only tool calls; asking again without tools");
              lastWithoutTools = true;
              callIndex--; // repeat the last call
              continue;
            }
            break;
          }
          // A reply cut off mid tool call: never run a half-written tool.
          if (result.stopReason === "max_tokens" && result.toolUses.length > 0) break;

          const outcomes: { name: string; ok: boolean }[] = [];
          const toolResults: { id: string; name: string; content: string; isError: boolean }[] = [];
          for (const use of result.toolUses) {
            toolsUsed.push(use.name);
            const ran = await runTool(use, args, toolCtx(), sources, {
              searchesLeft: COACH_MAX_SEARCHES - searches,
              onSearch: () => searches++,
              pushBlock,
              send,
              last,
              model: answeredBy,
            });
            outcomes.push({ name: use.name, ok: ran.ok });
            toolResults.push({ id: use.id, name: use.name, content: ran.content, isError: !ran.ok });
          }
          visuals.setSourceCount(sources.length);

          const turnHasText = segments.some((s) => s.type === "text" && s.text.trim());
          const next = decideNext({ stopReason: result.stopReason, outcomes, callIndex, maxCalls: COACH_MAX_CALLS, turnHasText });
          if (next === "end") break;
          client.appendToolRound(toolResults);
        }
        sendVisual(visuals.end());
      } catch (error) {
        console.error("[polya-coach] turn failed:", error);
        failure = { error: UNAVAILABLE, code: "unavailable" };
      }
      if (answeredBy !== args.client.model) console.info(`[polya-coach] answered by ${answeredBy} after ${args.client.model}`);
      for (const f of visuals.failures) console.warn(`[polya-coach] visual ${f.index} (${f.kind}) not shown: ${f.code}: ${f.detail}`);
      for (const d of visuals.droppedItems) console.warn(`[polya-coach] visual ${d.index}: quiz item dropped: ${d.detail}`);

      // Save whatever the student saw. A turn that produced nothing is not
      // saved, so the student (or the page) can simply try again.
      let messageId: string | null = null;
      if (segments.length > 0) {
        messageId = await persist(args, segments, sources, usage, answeredBy, { calls, tools: toolsUsed, failed: failure?.code ?? null });
      }
      await trackServer(args.userId, "coach_turn", args.exam.course_id, {
        kind: args.eventMeta?.kind ?? "message",
        calls,
        tools: toolsUsed,
        photos: args.photoPaths.length,
        failed: failure?.code ?? null,
        input_tokens: usage.input_tokens,
        cache_read_tokens: usage.cache_read_input_tokens,
        cache_write_tokens: usage.cache_creation_input_tokens,
      });
      await logVisualFailures(args, messageId, answeredBy, visuals);
      if (failure) send("error", failure);
      send("done", { message_id: messageId, usage });
      if (open) {
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      }
    },
    cancel() {
      open = false;
    },
  });

  return new Response(stream, {
    headers: { ...corsHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
}

// ---------------------------------------------------------------------------
// Tools.
// ---------------------------------------------------------------------------
interface RunHooks {
  searchesLeft: number;
  onSearch: () => void;
  pushBlock: (block: CoachBlock) => void;
  send: (event: string, data: unknown) => void;
  last: boolean;
  /** The model answering this turn, saved with any question it writes. */
  model: string;
}

type Ran = { ok: boolean; content: string };

async function runTool(
  use: { id: string; name: string; input: Record<string, unknown> | null; raw: string },
  args: TurnArgs,
  ctx: ToolContext,
  sources: EvidenceSource[],
  hooks: RunHooks,
): Promise<Ran> {
  if (use.input === null) {
    return { ok: false, content: JSON.stringify({ INVALID_JSON: use.raw.slice(0, 2_000) }) };
  }
  const checked = validateToolInput(use.name, use.input, ctx);
  if (!checked.ok) return { ok: false, content: checked.error };
  // A data tool on the last call has no next call to read its result.
  if (hooks.last && TOOL_KIND[use.name as ToolName] === "data") return { ok: false, content: "No more lookups this turn." };
  try {
    return await execute(checked.value, args, sources, hooks);
  } catch (error) {
    console.error(`[polya-coach] tool ${use.name} failed:`, error);
    return { ok: false, content: "That didn't work just now. Carry on without it." };
  }
}

async function execute(input: ToolInput, args: TurnArgs, sources: EvidenceSource[], hooks: RunHooks): Promise<Ran> {
  const { userId, exam } = args;
  switch (input.name) {
    case "search_course": {
      if (hooks.searchesLeft <= 0) return { ok: false, content: "No more searches this turn; teach from the evidence you have." };
      if ((await claimAiBudget(service, "gemini", userId, estimateEmbeddingUnits(input.query.length))) !== "ok") {
        return { ok: false, content: "Search isn't available right now; teach from the evidence you have." };
      }
      hooks.onSearch();
      const units = await retrieve(args.userClient, exam.course_id, input.query, args.excludeRoles);
      const seen = new Set(sources.map((s) => s.unit_id));
      const fresh = units.filter((u) => !seen.has(u.unit_id));
      if (fresh.length === 0) return { ok: true, content: "No further course passages matched." };
      const offset = sources.length;
      const added = buildSources(fresh).map((s) => ({ ...s, n: s.n + offset }));
      sources.push(...added);
      hooks.send("sources", { sources, conversation_id: args.conversationId, policy_mode: args.mode });
      return { ok: true, content: evidenceBlock(added, fresh) };
    }

    case "show_inventory":
      hooks.pushBlock({ type: "inventory", inventory: args.context.inventory });
      return { ok: true, content: `Shown to the student.\n${inventorySummary(args.context.inventory)}` };

    case "ask_question": {
      const { question } = input;
      const { data: row, error } = await service
        .from("polya_practice_questions")
        .insert({
          user_id: userId,
          course_id: exam.course_id,
          exam_id: exam.id,
          topic_id: input.topicIds[0],
          topic_ids: input.topicIds,
          origin: "coach",
          hide_topic: input.hideTopic,
          difficulty: input.difficulty,
          conversation_id: args.conversationId,
          stem: question.stem,
          parts: question.parts,
          sources,
          model: hooks.model,
        })
        .select("id")
        .single();
      if (error || !row) throw error ?? new Error("question insert returned nothing");
      const { error: keyError } = await service.from("polya_practice_keys").insert({
        question_id: row.id,
        user_id: userId,
        answers: question.keys,
        explanation: question.explanation,
        verification: { checked_by: "fixed rules", origin: "coach" },
      });
      if (keyError) {
        await service.from("polya_practice_questions").delete().eq("id", row.id);
        throw keyError;
      }
      hooks.pushBlock({
        type: "question",
        question: {
          id: row.id as string,
          stem: question.stem,
          parts: question.parts,
          difficulty: input.difficulty,
          hide_topic: input.hideTopic,
          ...(input.hideTopic ? {} : { topic_ids: input.topicIds }),
        },
      });
      return { ok: true, content: "The question is in front of the student. End your message now; they answer next." };
    }

    case "set_topic_stage": {
      const { error } = await service
        .from("polya_study_topics")
        .update({ stage: input.stage, stage_note: input.note || null, stage_updated_at: new Date().toISOString() })
        .eq("id", input.topicId)
        .eq("user_id", userId);
      if (error) throw error;
      const topic = args.context.topics.find((t) => t.id === input.topicId);
      if (topic) topic.stage = input.stage;
      hooks.pushBlock({ type: "stage", topic_id: input.topicId, title: input.title, stage: input.stage, note: input.note });
      return { ok: true, content: "Recorded." };
    }

    case "log_error": {
      const { data, error } = await service
        .from("polya_study_errors")
        .insert({
          user_id: userId,
          exam_id: exam.id,
          topic_id: input.topicId,
          question_id: args.eventIds.questionId,
          attempt_id: args.eventIds.attemptId,
          what: input.what,
          why: input.why,
          fix: input.fix,
        })
        .select("id, created_at")
        .single();
      if (error || !data) throw error ?? new Error("error insert returned nothing");
      hooks.pushBlock({
        type: "error_logged",
        error: {
          id: data.id as string,
          topic_id: input.topicId,
          question_id: args.eventIds.questionId,
          what: input.what,
          why: input.why,
          fix: input.fix,
          created_at: data.created_at as string,
        },
      });
      return { ok: true, content: "Added to the student's mistake log." };
    }

    case "save_plan": {
      // Keep ticks on tasks the new plan carries over unchanged.
      const done = new Set(
        (args.context.plan?.days ?? []).flatMap((d) => d.items.filter((i) => i.done).map((i) => `${d.date}|${i.text}`)),
      );
      for (const day of input.plan.days) for (const item of day.items) item.done = done.has(`${day.date}|${item.text}`);
      const updatedAt = new Date().toISOString();
      const { error } = await service
        .from("polya_exams")
        .update({ plan: input.plan, plan_updated_at: updatedAt })
        .eq("id", exam.id)
        .eq("user_id", userId);
      if (error) throw error;
      args.context.plan = input.plan;
      hooks.pushBlock({ type: "plan", plan: input.plan, updated_at: updatedAt });
      return { ok: true, content: "Saved and shown to the student." };
    }

    case "suggest_replies":
      hooks.pushBlock({ type: "replies", replies: input.replies });
      return { ok: true, content: "Shown." };

    case "create_mock_exam": {
      if (!(await withinDailyCap(service, userId, COACH_MOCK_DAILY_BUCKET, COACH_MOCK_DAILY_LIMIT))) {
        return { ok: false, content: "The student has set up as many mock exams as allowed today. Suggest one tomorrow." };
      }
      const { data, error } = await service
        .from("polya_mock_exams")
        .insert({
          user_id: userId,
          course_id: exam.course_id,
          exam_id: exam.id,
          title: input.title,
          minutes: input.minutes,
          spec: input.spec,
        })
        .select("id")
        .single();
      if (error || !data) throw error ?? new Error("mock insert returned nothing");
      hooks.pushBlock({
        type: "mock",
        mock: { id: data.id as string, title: input.title, minutes: input.minutes, question_count: input.spec.question_count },
      });
      return { ok: true, content: "Set up. The student starts it from the card when ready. End your message now." };
    }
  }
}

// ---------------------------------------------------------------------------
// Saving the turn.
// ---------------------------------------------------------------------------
async function persist(
  args: TurnArgs,
  segments: CoachSegment[],
  sources: EvidenceSource[],
  usage: StreamUsage,
  model: string,
  meta: { calls: number; tools: string[]; failed: string | null },
): Promise<string | null> {
  const topicTitle = (id: string) => args.context.topics.find((t) => t.id === id)?.title ?? null;
  const content = segments
    .map((s) =>
      s.type === "text" ? s.text.trim() : s.type === "block" ? blockSummary(s.block, topicTitle) : s.spec ? visualNote(s.spec) : ""
    )
    .filter(Boolean)
    .join("\n\n");
  try {
    await service.from("polya_messages").insert({
      user_id: args.userId,
      conversation_id: args.conversationId,
      role: "user",
      content: args.studentMessage ?? (args.eventMeta ? eventContent(args.eventMeta) : ""),
      meta: args.eventMeta ?? (args.photoPaths.length > 0 ? { images: args.photoPaths } : null),
    });
    const { data } = await service
      .from("polya_messages")
      .insert({
        user_id: args.userId,
        conversation_id: args.conversationId,
        role: "assistant",
        content,
        blocks: segments,
        sources,
        policy_mode: args.mode,
        model,
        usage,
        meta: { kind: "turn", ...meta },
      })
      .select("id")
      .single();
    await service
      .from("polya_conversations")
      .update({ last_message_at: new Date().toISOString() })
      .eq("id", args.conversationId);
    return (data?.id as string) ?? null;
  } catch (error) {
    console.error("[polya-coach] persist failed:", error);
    return null;
  }
}

// Visuals that failed validation, for polya_visual_events (no text, codes only).
async function logVisualFailures(args: TurnArgs, messageId: string | null, model: string, turn: VisualTurn): Promise<void> {
  if (turn.failures.length === 0) return;
  const { error } = await service.from("polya_visual_events").insert(
    turn.failures.map((failure) => ({
      user_id: args.userId,
      conversation_id: args.conversationId,
      message_id: messageId,
      surface: "coach",
      visual_index: Math.min(failure.index, 9),
      kind: failure.kind,
      model,
      event: "validation_error",
      error_code: failure.code,
    })),
  );
  if (error) console.error("[polya-coach] visual event log failed:", error.message);
}
