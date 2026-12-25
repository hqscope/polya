// polya-tutor — course-aware tutoring over SSE.
// Flow: POST only -> auth -> input caps -> hourly window -> ownership, study
// mode and history (read together, ownership judged first) -> daily meter ->
// AI budget (all fail closed) -> hybrid retrieve -> build prompt (charter+policy
// cached, evidence untrusted-framed) -> stream the teaching model
// (teaching-model.ts: Claude Sonnet 5 unless POLYA_TEACHING_MODEL says Gemini 4
// Neon, with Claude as the fallback) -> emit sources, then text deltas and any
// checked visuals, then done; persist both messages before closing.
import { corsHeaders, json } from "../_shared/cors.ts";
import { HttpError, requireAuthUser, createUserClient } from "../_shared/auth-user.ts";
import { assertConversationOwned, assertCourseOwned } from "../_shared/authz.ts";
import { trackServer } from "../_shared/events.ts";
import { service } from "../_shared/service.ts";
import { checkAndCountTutorUsage } from "../_shared/usage.ts";
import { checkMessageWithPhotos, TUTOR_MESSAGE_MAX_CHARS } from "../_shared/tutor-limits.ts";
import { aiBusyResponse, claimAiBudget, estimateModelUnits } from "../_shared/ai-budget.ts";
import { GEMINI_TUTOR_THINKING, modelChain, providerFor, teachingConfig } from "../_shared/teaching-model.ts";
import { createTeachingClient, shouldFallBack, type CallOutcome } from "../_shared/teaching-client.ts";
import type { TeachingMessage } from "../_shared/gemini-stream.ts";
import { assistantHistoryText, VisualTurn, type VisualOut } from "../_shared/visual-turn.ts";
import { logVisualFailures } from "../_shared/visual-events.ts";
import type { StreamUsage } from "../_shared/anthropic-stream.ts";
import { claimRateLimit, withinDailyCap } from "../_shared/rate-limit.ts";
import {
  CHAT_PHOTOS_DAILY_BUCKET,
  CHAT_PHOTOS_DAILY_LIMIT,
  CHAT_PHOTOS_LIMIT_MESSAGE,
  HOUR_SECONDS,
  TUTOR_HOURLY_BUCKET,
  TUTOR_HOURLY_LIMIT,
} from "../_shared/polya-rate-limits.ts";
import {
  CHAT_IMAGE_INPUT_CHARS,
  CHAT_IMAGES_MAX,
  historyText,
  PHOTOS_NEED_ACCOUNT_MESSAGE,
  messageWithPhotos,
  parseChatImages,
  photoTitle,
  searchText,
} from "../_shared/chat-images.ts";
import { loadTurnPhotos, signChatPhotos } from "../_shared/chat-photos.ts";
import {
  PHOTO_SEARCH_MAX_TOKENS,
  PHOTO_SEARCH_MODEL,
  photoSearchInputChars,
  transcribePhotosForSearch,
} from "../_shared/image-query.ts";
import { expand, searchCourse, type RetrievedUnit } from "../_shared/retrieval.ts";
import { retrieveMaterial } from "../_shared/focused-retrieval.ts";
import { parseFocus } from "../_shared/material-focus.ts";
import { excludedRolesFor } from "../_shared/study-rules.ts";
import { historyFetchLimit, historyWindowSize, withHistoryBreakpoint } from "../_shared/history-cache.ts";
import {
  buildSources,
  studentSources,
  buildSystemBlocks,
  buildUserTurn,
  classifyIntent,
  LECTURE_CONTEXT_MAX_CHARS,
  masteryAskBlock,
  masteryJudgeBlock,
  normalizeLectureContext,
  parseVerdictLine,
  type EvidenceSource,
  type LectureContext,
  type MasteryVerdict,
  type PolicyMode,
} from "../_shared/prompts.ts";

const env = (name: string) => Deno.env.get(name);
const TEACHING = teachingConfig(env);
if (TEACHING.unknownModel) {
  console.warn(`[polya-tutor] POLYA_TEACHING_MODEL "${TEACHING.unknownModel}" isn't a teaching model; using ${TEACHING.model}`);
}
// Haiku 5.5 is the cheap tier (10x cheaper than Haiku 4.5). Its safety
// classifiers can decline a turn with stop_reason "refusal" and it has no
// server-side fallback, so streamTutor retries a declined turn on the
// fallback model (modelChain), as it does a failed or blocked Gemini turn.
const MODEL_ALLOWLIST = new Set(["claude-sonnet-5", "claude-haiku-5-5"]);
const MAX_TOKENS = 2048;
// With visuals on, a reply may carry a visual's spec as well as its text:
// at 2,048 tokens, 7 of 60 eval replies on Neon and 2 of 6 diagram replies
// on Claude ran out mid-visual (npm run eval:visuals, 2026-12-06).
const VISUALS_MAX_TOKENS = 4096;
// The newest 12 to 17 stored rows: the window's start moves in steps so the
// cached history prefix survives between turns (history-cache.ts).
const HISTORY_TURNS = 12;
// COSTS.md §2's upper case (charter, ~24 evidence units, 12-turn history) is
// about 13,300 input tokens; at the budget's 3 chars/token that's ~40k chars.
const TUTOR_BASE_INPUT_CHARS = 42_000;
const ANTHROPIC_KEY = env("ANTHROPIC_API_KEY") ?? "";
const GEMINI_KEY = env("GEMINI_API_KEY") ?? "";

interface TutorBody {
  conversation_id?: string;
  course_id: string;
  // Only IDs are accepted. Read the material through this student's session.
  material?: unknown;
  message?: string;
  // Paths of photos the student attached (`<uid>/chat/<uuid>.jpg`); checked by parseChatImages.
  images?: unknown;
  attempt?: boolean;
  model?: string;
  // Lecture Mode. Either a plain string (the board text box) or a structured
  // window from a capture client; normalizeLectureContext collapses both.
  context?: unknown;
  // Mastery check: "start" makes the tutor pose one transfer question (a
  // polya_mastery_checks row is created); "answer" judges the student's
  // independent attempt at that question and records the verdict.
  mastery?: { phase: "start"; concept: string } | { phase: "answer"; check_id: string };
}

interface MasteryContext {
  phase: "start" | "answer";
  concept: string;
  checkId: string | null;
  question: string;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  // A-17: a tutor turn is always a JSON POST.
  if (request.method !== "POST") {
    return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
  }

  let user;
  try {
    user = await requireAuthUser(request);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 401;
    return json({ error: "Please sign in again.", code: "unauthorized" }, status);
  }

  let body: TutorBody;
  try {
    body = (await request.json()) as TutorBody;
  } catch {
    return json({ error: "Something went wrong sending that. Please try again.", code: "bad_request" }, 400);
  }
  const focus = parseFocus(body?.material);
  if (body?.material !== undefined && !focus) {
    return json({ error: "Choose a reading from Materials again.", code: "material_unavailable" }, 400);
  }
  const photoCheck = parseChatImages(user.id, body?.images);
  if (!photoCheck.ok) {
    return photoCheck.reason === "too_many"
      ? json({ error: `You can add up to ${CHAT_IMAGES_MAX} photos to a message.`, code: "bad_request" }, 400)
      : json({ error: "That photo isn't available. Try adding it again.", code: "bad_request" }, 400);
  }
  const photoPaths = photoCheck.paths;
  if (photoPaths.length > 0 && user.isAnonymous) {
    return json({ error: PHOTOS_NEED_ACCOUNT_MESSAGE, code: "unauthorized" }, 401);
  }
  const messageCheck = checkMessageWithPhotos(body?.message, photoPaths.length);
  if (!body?.course_id || messageCheck === "missing") {
    return json({ error: "Missing course or message.", code: "bad_request" }, 400);
  }
  if (messageCheck === "too_long") {
    return json(
      {
        error: `That message is too long. Please keep it under ${TUTOR_MESSAGE_MAX_CHARS.toLocaleString("en-US")} characters.`,
        code: "too_long",
      },
      413,
    );
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const model = body.model && MODEL_ALLOWLIST.has(body.model) ? body.model : TEACHING.model;

  // A-17: hourly per-user window under the daily meter below. Keyed on the
  // user alone (no client-supplied id), so it can run before the ownership
  // checks. Fails closed: a limiter error refuses the turn.
  if (!(await claimRateLimit(service, `user:${user.id}`, TUTOR_HOURLY_BUCKET, TUTOR_HOURLY_LIMIT, HOUR_SECONDS))) {
    return json(
      {
        error: "You're sending messages quickly. Take a short break and try again in a little while.",
        code: "rate_limited",
      },
      429,
    );
  }

  // Client-supplied ids are written under via the service client (bypasses
  // RLS), so ownership must be proven before metering or any write.
  // The other reads go out with the checks to save round trips. They're free,
  // run as the student or on the student's own photos, and aren't used until
  // the checks have passed.
  const userClient = createUserClient(request);
  const [checks, recentRows, signedPhotos, { data: course }, { data: policy, error: policyError }] = await Promise.all([
    Promise.allSettled([
      assertCourseOwned(user.id, body.course_id),
      body.conversation_id ? assertConversationOwned(user.id, body.conversation_id, body.course_id) : null,
      resolveMastery(user.id, body),
    ]),
    // Newest first, for an existing conversation.
    body.conversation_id ? loadRecentRows(userClient, body.conversation_id) : [],
    signChatPhotos(photoPaths),
    userClient.from("polya_courses").select("name").eq("id", body.course_id).maybeSingle(),
    userClient
      .from("polya_course_policies")
      .select("mode, instructor_note")
      .eq("course_id", body.course_id)
      .maybeSingle(),
  ]);
  const refused = checks.find((check) => check.status === "rejected");
  if (refused) {
    const error = refused.reason;
    if (error instanceof HttpError) {
      const code =
        error.status === 403 ? "forbidden" : error.status === 400 ? "bad_request" : "not_found";
      return json({ error: error.message, code }, error.status);
    }
    console.error("[polya-tutor] ownership check failed:", error);
    return json(
      { error: "The tutor is unavailable right now. Please try again in a moment.", code: "unavailable" },
      503,
    );
  }
  const mastery = checks[2].status === "fulfilled" ? checks[2].value : null;

  // This turn's photos plus any from the previous photo message still in play,
  // before metering so a missing photo costs the student nothing. Earlier
  // photos come from the newest HISTORY_TURNS rows, as before the stepped window.
  const photos = signedPhotos &&
    (await loadTurnPhotos(user.id, photoPaths, recentRows.slice(0, HISTORY_TURNS), signedPhotos));
  if (!photos) {
    return json({ error: "That photo isn't available. Try adding it again.", code: "bad_request" }, 400);
  }

  // A mastery answer is the student working unaided, so the room is withheld
  // on that turn: it would invalidate the check, and it would hand whatever is
  // on a projector screen a route into the VERDICT control channel below.
  const lectureContext = normalizeLectureContext(body.context);
  const effectiveLecture = mastery?.phase === "answer" ? null : lectureContext;

  // Not knowing the student's mode means the strictest one, not the default.
  if (policyError) console.error("[polya-tutor] study mode lookup failed:", policyError.message);
  const mode = (policyError ? "practice" : policy?.mode ?? "guided") as PolicyMode;
  const studyNote = policy?.instructor_note ?? null; // column name is historical
  const courseName = course?.name ?? "your course";

  // A stale reading link must not cost a turn or change to searching the entire course.
  let focused: RetrievedUnit[] | null = null;
  if (focus) {
    if (policyError) return json({ error: "Couldn’t check the study mode. Try again.", code: "unavailable" }, 503);
    try {
      focused = await retrieveMaterial(userClient, user.id, body.course_id, focus,
        mastery?.phase === "answer" ? mastery.question : message, mode);
    } catch {
      return json({ error: "Couldn’t open that reading. Try again.", code: "unavailable" }, 503);
    }
    if (!focused.length) {
      return json({ error: "That reading is unavailable in this study mode. Choose another in Materials or remove it.", code: "material_unavailable" }, 404);
    }
  }

  const meter = await checkAndCountTutorUsage(user.id);
  if (meter.unavailable) {
    return json(
      { error: "The tutor is unavailable right now. Please try again in a moment.", code: "unavailable" },
      503,
    );
  }
  if (!meter.allowed) {
    return json(
      { error: "You've reached today's study-chat limit. It resets tomorrow.", code: "rate_limited" },
      429,
    );
  }

  // Photos have their own daily cap, shared with the exam coach.
  if (
    photoPaths.length > 0 &&
    !(await withinDailyCap(service, user.id, CHAT_PHOTOS_DAILY_BUCKET, CHAT_PHOTOS_DAILY_LIMIT, photoPaths.length))
  ) {
    return json({ error: CHAT_PHOTOS_LIMIT_MESSAGE, code: "rate_limited" }, 429);
  }

  // Project-wide daily Claude budget (R-5), charged before retrieval at this
  // turn's ceiling: evidence, history and charter (TUTOR_BASE_INPUT_CHARS)
  // plus the message, any lecture context and photos, and the full output
  // allowance; plus the quick read of this turn's photos for the search.
  // Fails closed: over budget or a metering error both get the busy 503.
  const photoCount = photos.current.length + photos.earlier.length;
  // A Neon turn is charged to the Gemini budget; the photo read stays on Claude's.
  const turnInputChars =
    TUTOR_BASE_INPUT_CHARS + message.length + (effectiveLecture ? LECTURE_CONTEXT_MAX_CHARS : 0) +
    photoCount * CHAT_IMAGE_INPUT_CHARS;
  const photoSearchUnits = photos.current.length > 0
    ? estimateModelUnits(PHOTO_SEARCH_MODEL, photoSearchInputChars(photos.current.length), PHOTO_SEARCH_MAX_TOKENS)
    : 0;
  const maxTokens = TEACHING.visuals ? VISUALS_MAX_TOKENS : MAX_TOKENS;
  const turnUnits = estimateModelUnits(model, turnInputChars, maxTokens);
  const budget = providerFor(model) === "anthropic"
    ? await claimAiBudget(service, "anthropic", user.id, turnUnits + photoSearchUnits)
    : await claimBoth(user.id, turnUnits, photoSearchUnits);
  if (budget !== "ok") {
    return aiBusyResponse({ headers: corsHeaders });
  }
  // Charged only if this turn has to fall back to Claude.
  const claimFallback = async (fallbackModel: string) =>
    (await claimAiBudget(service, "anthropic", user.id, estimateModelUnits(fallbackModel, turnInputChars, maxTokens))) === "ok";

  // Read photos for the course search and thread title. The answer sees the photos themselves.
  const transcript = await transcribePhotosForSearch(photos.current);

  // Recent history, oldest first for the model. Stored rows never change, so
  // the history renders byte-identically turn to turn; the breakpoint on its
  // last message lets the next turn read it from cache (the third of four
  // breakpoints, after the two system blocks).
  const history = withHistoryBreakpoint(
    [...recentRows].reverse().map((row) => ({
      role: row.role as "user" | "assistant",
      content: row.role === "user" ? historyText(row.content, row.meta) : assistantHistoryText(row.content, row.meta),
    })),
  );

  // Intent + retrieval (without solution keys in Practice). A mastery-answer
  // turn retrieves on the check question — that's what the evidence must judge
  // the attempt against. A photo's text joins the typed message for both.
  const intent = classifyIntent(message || transcript, body.attempt);
  const excludeRoles = excludedRolesFor(mode);
  // A photo with no text that couldn't be read still needs something to search on.
  const retrievalQuery = mastery?.phase === "answer" ? mastery.question : searchText(message, transcript) || courseName;
  // A new conversation is created only once there is something to answer from.
  const title = photoTitle(message, transcript);
  let units: RetrievedUnit[];
  let conversationId: string;
  try {
    const hits = focused ? [] : await searchCourse(userClient, body.course_id, retrievalQuery, excludeRoles);
    [units, conversationId] = await Promise.all([
      focused ?? expand(userClient, body.course_id, hits, excludeRoles),
      ensureConversation(user.id, body, title),
    ]);
  } catch (error) {
    console.error("[polya-tutor] turn setup failed:", error);
    return json(
      { error: "The tutor is unavailable right now. Please try again in a moment.", code: "unavailable" },
      503,
    );
  }
  const sources = buildSources(units, mode);

  // Prompt assembly.
  const systemBlocks = buildSystemBlocks(courseName, mode, studyNote, {
    visuals: TEACHING.visuals ? { allowHtml: TEACHING.visualsHtml } : null,
  });
  const masteryBlock =
    mastery?.phase === "start"
      ? `\n\n${masteryAskBlock(mastery.concept)}`
      : mastery?.phase === "answer"
        ? `\n\n${masteryJudgeBlock(mastery.question)}`
        : "";
  const userTurn = buildUserTurn({
    intent,
    mode,
    masteryBlock,
    lecture: effectiveLecture,
    sources,
    units,
    message: messageWithPhotos(message, photos.current.length, photos.earlier.length),
  });
  const userContent = photos.blocks.length > 0 ? [...photos.blocks, { type: "text" as const, text: userTurn }] : userTurn;
  const messages = [...history, { role: "user" as const, content: userContent }];

  return streamTutor({
    userId: user.id,
    courseId: body.course_id,
    conversationId,
    // A first question that failed may have been reworded since it named the thread.
    title: recentRows.length === 0 ? title : null,
    model,
    systemBlocks,
    messages,
    sources,
    mode,
    studentMessage: message,
    photoPaths,
    mastery,
    lecture: effectiveLecture,
    maxTokens,
    allowHtml: TEACHING.visualsHtml,
    claimFallback,
  });
});

// A Gemini turn with photos: the turn on the Gemini budget, the photo read
// (Claude) on Anthropic's. Both must clear.
async function claimBoth(userId: string, turnUnits: number, photoSearchUnits: number): Promise<"ok" | "busy"> {
  const gemini = await claimAiBudget(service, "gemini", userId, turnUnits);
  if (gemini !== "ok" || photoSearchUnits === 0) return gemini === "ok" ? "ok" : "busy";
  return (await claimAiBudget(service, "anthropic", userId, photoSearchUnits)) === "ok" ? "ok" : "busy";
}

// Validate the mastery request and load the check being answered. Throws
// HttpError on any ownership/state mismatch.
async function resolveMastery(userId: string, body: TutorBody): Promise<MasteryContext | null> {
  if (!body.mastery) return null;
  if (body.mastery.phase === "start") {
    const concept = body.mastery.concept?.trim().slice(0, 200);
    if (!concept) throw new HttpError("Missing concept for the check.", 400);
    return { phase: "start", concept, checkId: null, question: "" };
  }
  const { data } = await service
    .from("polya_mastery_checks")
    .select("id, user_id, course_id, question, status")
    .eq("id", body.mastery.check_id)
    .maybeSingle();
  if (!data || data.user_id !== userId || data.course_id !== body.course_id) {
    throw new HttpError("That check isn't available.", 404);
  }
  if (data.status !== "asked") {
    throw new HttpError("That check is already finished — start a new one.", 400);
  }
  return { phase: "answer", concept: "", checkId: data.id as string, question: data.question as string };
}

// The conversation's most recent stored rows, newest first: the stepped
// window over all of them (history-cache.ts), counted in the same query. Read
// as the student (RLS), after assertConversationOwned. Without a count it
// falls back to the newest HISTORY_TURNS rows.
async function loadRecentRows(
  userClient: ReturnType<typeof createUserClient>,
  conversationId: string,
): Promise<Array<{ role: string; content: string; meta: unknown }>> {
  const { data, count } = await userClient
    .from("polya_messages")
    .select("role, content, meta", { count: "exact" })
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(historyFetchLimit(HISTORY_TURNS));
  const rows = (data ?? []) as Array<{ role: string; content: string; meta: unknown }>;
  const keep = typeof count === "number" ? historyWindowSize(count, HISTORY_TURNS) : HISTORY_TURNS;
  return rows.slice(0, keep);
}

// Ownership of a client-supplied conversation_id is asserted up front in the
// request handler (assertConversationOwned) before this runs.
async function ensureConversation(userId: string, body: TutorBody, title: string): Promise<string> {
  if (body.conversation_id) return body.conversation_id;
  const { data, error } = await service
    .from("polya_conversations")
    .insert({ user_id: userId, course_id: body.course_id, title })
    .select("id")
    .single();
  if (error || !data) throw new Error(`conversation create failed: ${error?.message}`);
  return data.id as string;
}

interface StreamArgs {
  userId: string;
  courseId: string;
  conversationId: string;
  /** Names the thread when this is the first turn saved in it. */
  title: string | null;
  model: string;
  systemBlocks: ReturnType<typeof buildSystemBlocks>;
  // The newest user turn is content blocks when it carries photos.
  messages: TeachingMessage[];
  sources: EvidenceSource[];
  mode: PolicyMode;
  studentMessage: string;
  photoPaths: string[];
  mastery: MasteryContext | null;
  lecture: LectureContext | null;
  /** The reply's output cap, as the budget claim assumed. */
  maxTokens: number;
  allowHtml: boolean;
  /** Charges the fallback model's turn before a retry on it; false when the budget is spent. */
  claimFallback: (model: string) => Promise<boolean>;
}

// A judge turn must open with "VERDICT: x\n"; buffer at most this many chars
// while looking for it before concluding the model deviated.
const VERDICT_BUFFER_MAX = 48;

function streamTutor(args: StreamArgs): Response {
  const encoder = new TextEncoder();
  // A student who stops or leaves mid-answer still finds the turn saved.
  let open = true;

  const judging = args.mastery?.phase === "answer";

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          open = false;
        }
      };
      const close = () => {
        if (open) controller.close();
      };

      send("sources", {
        sources: studentSources(args.sources, args.mode),
        conversation_id: args.conversationId,
        policy_mode: args.mode,
        // Shape only. The window itself is a recording of a room and is never
        // echoed back, logged, or persisted.
        live_context: args.lecture
          ? {
              live: args.lecture.live,
              captured_at: args.lecture.capturedAt,
              transcript_chars: args.lecture.transcript?.length ?? 0,
              frames: args.lecture.frames.length,
              truncated: args.lecture.truncated,
            }
          : null,
      });

      // turn.text is what the student sees (verdict header and visual blocks
      // stripped); headerBuffer accumulates the opening line of a judge turn.
      // Visuals are split out whenever the model was told about them; a
      // mastery check shows none (its question and verdict stand alone).
      const turn = new VisualTurn(TEACHING.visuals, {
        mode: args.mode,
        sourceCount: args.sources.length,
        allowHtml: args.allowHtml,
      }, args.mastery === null);
      let verdict: MasteryVerdict | null = null;
      let headerBuffer = "";
      let headerDone = !judging;
      let usage: StreamUsage | null = null;
      let answeredBy = args.model;

      const show = (outs: VisualOut[]) => {
        for (const out of outs) {
          if (out.type === "text") send("delta", { text: out.text });
          else if (out.type === "visual_pending") send("visual_pending", { index: out.index, offset: out.offset });
          else if (out.type === "visual") send("visual", { index: out.index, offset: out.offset, spec: out.spec });
          else send("visual_error", { index: out.index });
        }
      };
      const emitText = (text: string) => {
        if (text) show(turn.push(text));
      };

      const consumeHeader = (chunk: string) => {
        headerBuffer += chunk;
        const newline = headerBuffer.indexOf("\n");
        if (newline === -1) {
          if (headerBuffer.length > VERDICT_BUFFER_MAX) {
            // Too long for a verdict line — the model deviated; forward as-is.
            headerDone = true;
            emitText(headerBuffer);
          }
          return;
        }
        verdict = parseVerdictLine(headerBuffer.slice(0, newline));
        headerDone = true;
        if (verdict) {
          send("mastery", { check_id: args.mastery!.checkId, verdict });
          emitText(headerBuffer.slice(newline + 1).replace(/^\s*\n/, ""));
        } else {
          emitText(headerBuffer);
        }
      };

      try {
        // Try the chosen model, then the fallback (Claude Sonnet 5), but only
        // while the student has seen nothing: a failed call, a broken stream,
        // a Claude refusal or a Gemini safety block before any text starts the
        // turn over; once text has streamed, a reply that breaks off is a
        // failed turn, never saved as if it were the whole answer.
        const chain = modelChain(args.model);
        let outcome: CallOutcome | null = null;
        for (let i = 0; i < chain.length; i++) {
          const model = chain[i];
          const hasNext = i + 1 < chain.length;
          if (i > 0 && !(await args.claimFallback(model))) break;
          const client = createTeachingClient({
            model,
            system: args.systemBlocks,
            messages: args.messages,
            maxTokens: args.maxTokens,
            effort: providerFor(model) === "gemini" ? GEMINI_TUTOR_THINKING : undefined,
            anthropic: { apiKey: ANTHROPIC_KEY },
            geminiKey: GEMINI_KEY,
          });
          let result: CallOutcome | "threw";
          try {
            result = await client.call({}, (out) => {
              if (!out.text) return;
              if (headerDone) emitText(out.text);
              else consumeHeader(out.text);
            });
          } catch (error) {
            if (!hasNext || turn.shown || headerBuffer) throw error;
            console.error(`[polya-tutor] ${model} stream failed:`, error);
            result = "threw";
          }
          if (shouldFallBack(result, turn.shown || headerBuffer.length > 0, hasNext)) {
            const reason = result === "threw" ? "stream error" : !result.ok ? `HTTP ${result.status}` : result.blocked ?? result.error;
            console.warn(`[polya-tutor] ${model} didn't answer (${reason}); retrying on ${chain[i + 1]}`);
            continue;
          }
          if (result === "threw") throw new Error(`${model} stream failed`);
          outcome = result;
          answeredBy = model;
          break;
        }
        if (!outcome) {
          send("error", { error: "The tutor is unavailable right now. Please try again." });
          close();
          return;
        }
        if (!outcome.ok) {
          console.error(`[polya-tutor] ${answeredBy} error:`, outcome.status, outcome.detail);
          send("error", { error: "The tutor is unavailable right now. Please try again." });
          close();
          return;
        }
        usage = outcome.usage;
        if (answeredBy !== args.model) console.info(`[polya-tutor] answered by ${answeredBy} after ${args.model}`);
        if (outcome.blocked) {
          send("error", { error: "The tutor couldn't answer that one. Try asking it a different way.", code: "declined" });
          close();
          return;
        }
        if (outcome.error) throw new Error(`${answeredBy} stream ended with: ${outcome.error}`);
        // Stream ended while still buffering (single-line reply).
        if (!headerDone) {
          verdict = parseVerdictLine(headerBuffer);
          headerDone = true;
          if (verdict) {
            send("mastery", { check_id: args.mastery!.checkId, verdict });
          } else {
            emitText(headerBuffer);
          }
        }
        show(turn.end());
        if (!turn.text.trim() && turn.visuals.length === 0) {
          send("error", { error: "The tutor is unavailable right now. Please try again." });
          close();
          return;
        }
      } catch (error) {
        console.error("[polya-tutor] stream error:", error);
        send("error", { error: "The tutor connection dropped. Please try again." });
        close();
        return;
      }
      for (const failure of turn.failures) {
        console.warn(`[polya-tutor] visual ${failure.index} (${failure.kind}) not shown: ${failure.code}: ${failure.detail}`);
      }
      for (const drop of turn.droppedItems) {
        console.warn(`[polya-tutor] visual ${drop.index}: quiz item dropped: ${drop.detail}`);
      }
      const displayText = turn.text;

      // Persist both turns (and the mastery outcome) before signalling done.
      const messageId = await persist(args, displayText, usage, answeredBy, turn);
      await logVisualFailures("tutor", args, messageId, answeredBy, turn);
      const masteryCheckId = await persistMastery(args, displayText, verdict);
      await trackServer(args.userId, "tutor_turn", args.courseId, {
        mode: args.mode,
        had_board_context: Boolean(args.lecture),
        context_live: args.lecture?.live ?? false,
        context_chars:
          (args.lecture?.typed?.length ?? 0) +
          (args.lecture?.transcript?.length ?? 0) +
          (args.lecture?.frames.reduce((sum, frame) => sum + frame.length, 0) ?? 0),
        context_frames: args.lecture?.frames.length ?? 0,
        context_truncated: args.lecture?.truncated ?? false,
        photos: args.photoPaths.length,
      });
      if (args.mastery?.phase === "answer" && verdict) {
        await trackServer(args.userId, "mastery_check_completed", args.courseId, { verdict });
        if (verdict === "pass") {
          await trackServer(args.userId, "mastery_check_passed", args.courseId);
        }
      }
      send("done", { message_id: messageId, usage, mastery_check_id: masteryCheckId });
      close();
    },
    cancel() {
      open = false;
    },
  });

  return new Response(stream, {
    headers: { ...corsHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
}

// Mastery bookkeeping after the stream: a "start" turn creates the check row
// (the streamed text IS the question); an "answer" turn records the verdict.
// Returns the check id for a start turn so the client can submit against it.
async function persistMastery(
  args: StreamArgs,
  displayText: string,
  verdict: MasteryVerdict | null,
): Promise<string | null> {
  if (!args.mastery) return null;
  try {
    if (args.mastery.phase === "start") {
      const { data, error } = await service
        .from("polya_mastery_checks")
        .insert({
          user_id: args.userId,
          course_id: args.courseId,
          conversation_id: args.conversationId,
          concept: args.mastery.concept,
          question: displayText,
          sources: studentSources(args.sources, args.mode),
          status: "asked",
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return (data?.id as string) ?? null;
    }
    if (verdict) {
      const { error } = await service
        .from("polya_mastery_checks")
        .update({
          verdict,
          feedback: displayText,
          status: "completed",
          completed_at: new Date().toISOString(),
        })
        .eq("id", args.mastery.checkId!);
      if (error) throw new Error(error.message);
    }
    // No parseable verdict → leave the check "asked" so the student can retry.
    return args.mastery.checkId;
  } catch (error) {
    console.error("[polya-tutor] mastery persist failed:", error);
    return null;
  }
}

async function persist(
  args: StreamArgs,
  assistantText: string,
  usage: StreamUsage | null,
  answeredBy: string,
  turn: VisualTurn,
): Promise<string | null> {
  try {
    const { error: questionError } = await service.from("polya_messages").insert({
      user_id: args.userId,
      conversation_id: args.conversationId,
      role: "user",
      content: args.studentMessage,
      meta: args.photoPaths.length > 0 ? { images: args.photoPaths } : null,
    });
    if (questionError) throw new Error(questionError.message);
    const { data, error } = await service
      .from("polya_messages")
      .insert({
        user_id: args.userId,
        conversation_id: args.conversationId,
        role: "assistant",
        content: assistantText,
        sources: studentSources(args.sources, args.mode),
        policy_mode: args.mode,
        model: answeredBy,
        usage,
        meta: turn.visuals.length > 0 ? { visuals: turn.visuals } : null,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await service
      .from("polya_conversations")
      .update({ last_message_at: new Date().toISOString(), ...(args.title ? { title: args.title } : {}) })
      .eq("id", args.conversationId);
    return (data?.id as string) ?? null;
  } catch (error) {
    console.error("[polya-tutor] persist failed:", error);
    return null;
  }
}
