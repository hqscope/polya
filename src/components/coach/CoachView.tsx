"use client";

import { FileUp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import CoachRail, { type RailOverride, type RailTab } from "@/components/coach/CoachRail";
import ExamStep from "@/components/coach/ExamStep";
import CoachThread, { type CardState, type Shared } from "@/components/coach/CoachThread";
import { QuickReplies, StageBadge, type TrackerTopic } from "@/components/coach/blocks";
import {
  AddPhotoButton,
  pastedPhotos,
  PhotoDropZone,
  PhotoTray,
  useChatPhotos,
  type ChatPhoto,
} from "@/components/chat/Photos";
import ComposerMore from "@/components/chat/ComposerMore";
import FailedReply from "@/components/chat/FailedReply";
import RejoiningReply from "@/components/chat/RejoiningReply";
import { useQuestionBox, useQuestionDraft } from "@/components/chat/useQuestionDraft";
import { follow, keepsFollowing } from "@/lib/follow-scroll";
import { newestMessages } from "@/lib/newest-messages";
import { photosLeft } from "@/lib/photos";
import { examDraftKey } from "@/lib/question-draft";
import { findSavedReply, FINISHING_MS } from "@/lib/saved-reply";
import SendButton from "@/components/chat/SendButton";
import ExamFiles from "@/components/study/ExamFiles";
import ExamForm from "@/components/study/ExamForm";
import PracticeSession from "@/components/study/PracticeSession";
import PracticeSet from "@/components/study/PracticeSet";
import QuickPractice from "@/components/study/QuickPractice";
import ReviewQueue from "@/components/study/ReviewQueue";
import TopicMap from "@/components/study/TopicMap";
import MaterialUpload from "@/components/import/MaterialUpload";
import BottomSheet from "@/components/ui/BottomSheet";
import { useMathReady } from "@/components/MathText";
import SourceSheet from "@/components/viewer/SourceSheet";
import { AI_BUSY_POLYA_STUDY } from "@/lib/ai-busy";
import {
  appendBlock,
  appendDelta,
  appendVisualPending,
  dropVisual,
  settleVisual,
  applyCoachBlock,
  latestPlanKey,
  latestReplies,
  toCoachMessages,
  togglePlanItem,
  type CoachMessage,
  type RailState,
} from "@/lib/coach";
import { streamCoach, type CoachEvent, type CoachStatus } from "@/lib/coach-stream";
import { FunctionError, invokeFunction } from "@/lib/functions";
import { localToday } from "@/lib/local-date";
import type { BuildState } from "@/lib/mock-client";
import { daysUntil, nextStep, type NextStep } from "@/lib/next-step";
import { PRACTICE_MINUTES, type PracticeMinutes } from "@/lib/practice-clock";
import { stepAfterPractice } from "@/lib/practice-end";
import { quickPractice, type PracticeItem } from "@/lib/practice-set";
import { reservedQuestions, reviewQueue, shortReview, type ReviewEntry } from "@/lib/review-queue";
import { fileSource } from "@/lib/sources";
import type { TutorSource } from "@/lib/sse";
import {
  examDateLabel,
  scoreLabel,
  TOPIC_SELECT,
  type AttemptRow,
  type CourseFile,
  type ExamFileMark,
  type ExamRow,
  type GradedAttempt,
  type MockRow,
  type PartResponse,
  type QuestionRow,
  type StudyErrorRow,
  type TopicRow,
} from "@/lib/study";
import { openDatabase } from "@/lib/supabase/lazy";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "@/lib/use-media-query";
import { useToday } from "@/lib/use-today";
import { tickTask } from "@/lib/tick-task";
import { POLYA_ERROR_OFFLINE, userMessage } from "@/lib/user-message";
import { errorStatus, progressByTopic, stagesByTopic } from "../../../supabase/functions/_shared/study-progress.ts";
import type { CoachQuestion } from "../../../supabase/functions/_shared/coach-blocks.ts";

interface Props {
  userId: string;
  courseId: string;
  exam: ExamRow;
  topics: TopicRow[];
  questions: QuestionRow[];
  attempts: AttemptRow[];
  marks: ExamFileMark[];
  files: CourseFile[];
  errors: StudyErrorRow[];
  mocks: MockRow[];
  mocksAvailable: boolean;
  conversationId: string | null;
  initialMessages: CoachMessage[];
  initialCards: Record<string, CardState>;
  /** The message a search result opened. */
  initialMessageId?: string;
  /** Back from a handed-in mock exam ("Review with Polya"). */
  reviewMockId: string | null;
  /** From the home page: open straight on the first missed question. */
  startReview: boolean;
  /** From the Study page: open straight into practice on this topic. */
  startTopicId: string | null;
}

type Turn = { message: string; photos?: ChatPhoto[] } | { event: CoachEvent; label: string | null };
type Failure = {
  message: string;
  canRetry: boolean;
  turn: Turn;
  /** The button's label, when it isn't "Try again". */
  action?: string;
  /** The answer is already saved: the button reloads the page to show it. */
  reload?: boolean;
};

const PASSTHROUGH = new Set(["too_long", "declined", "rate_limited", "unauthorized", "busy"]);

function failureFor(code: string | undefined, message: string, turn: Turn): Failure {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { message: POLYA_ERROR_OFFLINE, canRetry: true, turn };
  }
  if (code && PASSTHROUGH.has(code)) return { message, canRetry: code !== "too_long" && code !== "declined", turn };
  return { message: "Polya couldn't answer just now.", canRetry: true, turn };
}

// The server won't open a conversation that already has something in it. Either
// the opening is saved and this page is behind, or only its first half was
// saved, and then a message from the student gets the coach going.
async function openingConflict(conversationId: string | null, turn: Turn): Promise<Failure> {
  if (conversationId) {
    const { data, error } = await (await openDatabase())
      .from("polya_messages")
      .select("id")
      .eq("conversation_id", conversationId)
      .eq("role", "assistant")
      .limit(1);
    if (!error && data.length === 0) {
      return {
        message: "Polya's first message didn't come through.",
        canRetry: true,
        action: "Start now",
        turn: { message: "Let's get started." },
      };
    }
  }
  return { message: "Polya has already started. Reload the page to see it.", canRetry: true, action: "Reload", reload: true, turn };
}

const isOpening = (turn: Turn) => "event" in turn && turn.event.kind === "open";

type Practice = { items: PracticeItem[]; timerMinutes?: PracticeMinutes; previousScores?: Map<string, number> };

const reviewPractice = (rows: ReviewEntry[]): Practice => ({
  items: rows.map((row) => row.item),
  previousScores: new Map(rows.map((row) => [row.item.id, row.latestScore])),
});

// The exam coach: one conversation per exam that teaches, puts practice
// questions in front of the student, keeps the plan, tracks each topic's stage
// and the mistakes worth fixing, and sets up timed mock exams.
export default function CoachView(props: Props) {
  const { courseId } = props;
  const [exam, setExam] = useState(props.exam);
  const [rail, setRail] = useState<RailState>({
    plan: props.exam.plan ?? null,
    topics: props.topics,
    errors: props.errors,
    mocks: props.mocks,
  });
  const [mocksAvailable, setMocksAvailable] = useState(props.mocksAvailable);
  const [questions, setQuestions] = useState(props.questions);
  const [attempts, setAttempts] = useState(props.attempts);
  const [marks, setMarks] = useState(props.marks);
  const [messages, setMessages] = useState<CoachMessage[]>(props.initialMessages);
  const [target, setTarget] = useState(props.initialMessageId);
  const targetFound = messages.some((message) => message.localId === target);
  const [cards, setCards] = useState<Record<string, CardState>>(props.initialCards);
  const [conversationId, setConversationId] = useState(props.conversationId);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<CoachStatus | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The first turn has begun, so there's no more waiting for the coach to open.
  const [begun, setBegun] = useState(false);
  // The connection dropped mid-answer and Polya is looking for the finished one.
  const [rejoining, setRejoining] = useState(false);
  const { value: input, change, consume, returnIfEmpty } = useQuestionDraft(props.userId, examDraftKey(props.exam.id), "");
  // Photos waiting in the message box.
  const photos = useChatPhotos();
  const { release: releasePhotos, restore: restorePhotos } = photos;
  const [tab, setTab] = useState<RailTab>(props.startReview ? "mistakes" : "plan");
  const [override, setOverride] = useState<RailOverride>(null);
  const [sheet, setSheet] = useState<"rail" | "details" | null>(null);
  const [sheetSource, setSheetSource] = useState<TutorSource | null>(null);
  const [drill, setDrill] = useState<{ topicId: string | null } | null>(() =>
    props.topics.some((topic) => topic.id === props.startTopicId) ? { topicId: props.startTopicId } : null);
  const [practice, setPractice] = useState<Practice | null>(() => {
    const reserved = reservedQuestions(props.mocks);
    if (!props.startReview || !props.mocksAvailable || !reserved.known) return null;
    const { due } = reviewQueue({ ...props, reservedIds: reserved.ids, now: Date.now() });
    return due.length > 0 ? reviewPractice(shortReview(due)) : null;
  });
  const [choosing, setChoosing] = useState(false);
  const [editingExam, setEditingExam] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [activeCitation, setActiveCitation] = useState<{ messageId: string; n: number } | null>(null);
  const [sourcesFor, setSourcesFor] = useState<string | null>(null);
  const today = useToday() ?? "";
  const [now, setNow] = useState(() => Date.now());
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);

  const scrollRef = useRef<HTMLDivElement>(null);
  const returningToReview = useRef(false);
  const practiceButton = useRef<HTMLButtonElement>(null);
  const { inputRef, attachInput } = useQuestionBox(change);
  const nearBottom = useRef(true);
  // An opened thread starts at its end; a reply that arrives now is held at its start.
  const replying = useRef(false);
  const mathReady = useMathReady();
  const lastScrollTop = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const queue = useRef<Turn[]>([]);
  const busyRef = useRef(false);
  const localCounter = useRef(0);
  const conversationRef = useRef(conversationId);
  const started = useRef(false);
  // The saved replies on the page, so an earlier one is never taken for the one being looked for.
  const knownReplies = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    knownReplies.current = new Set(messages.flatMap((m) => m.kind === "assistant" ? m.messageId ?? [] : []));
  }, [messages]);

  const topicTitle = useCallback((id: string) => rail.topics.find((t) => t.id === id)?.title ?? null, [rail.topics]);

  // --- the rail follows the database after a turn changes anything -----------
  const resync = useCallback(async () => {
    const supabase = await openDatabase();
    const [topics, examRow, errors, mocks] = await Promise.all([
      supabase.from("polya_study_topics").select(TOPIC_SELECT).eq("exam_id", exam.id).order("position", { ascending: true }),
      supabase.from("polya_exams").select("plan").eq("id", exam.id).maybeSingle(),
      supabase
        .from("polya_study_errors")
        .select("id, topic_id, question_id, what, why, fix, created_at")
        .eq("exam_id", exam.id)
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("polya_mock_exams")
        .select("id, title, minutes, status, question_ids, started_at, due_at, submitted_at, score, created_at")
        .eq("exam_id", exam.id)
        .order("submitted_at", { ascending: false, nullsFirst: true })
        .order("created_at", { ascending: false })
        .limit(20),
    ]);
    setMocksAvailable(!mocks.error);
    setRail((current) => ({
      plan: examRow.error ? current.plan : ((examRow.data?.plan as RailState["plan"]) ?? null),
      topics: topics.error ? current.topics : ((topics.data ?? []) as TopicRow[]),
      errors: errors.error ? current.errors : ((errors.data ?? []) as StudyErrorRow[]),
      mocks: mocks.error ? current.mocks : ((mocks.data ?? []) as MockRow[]),
    }));
    setNow(Date.now());
  }, [exam.id]);

  const runTurn = useCallback(
    async (turn: Turn, again = false) => {
      if (busyRef.current) {
        if ("event" in turn) queue.current.push(turn);
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setBegun(true);
      setStatus(null);
      setFailure(null);
      setNotice(null);
      setTarget(undefined);
      nearBottom.current = true;
      replying.current = true;

      const n = ++localCounter.current;
      const promptId = `local-${n}-in`;
      const replyId = `local-${n}-out`;
      const prompt: CoachMessage | null = "message" in turn
        ? { localId: promptId, kind: "user", text: turn.message, ...(turn.photos?.length ? { photos: turn.photos } : {}) }
        : turn.label
        ? { localId: promptId, kind: "event", label: turn.label }
        : null;
      setMessages((prev) => [
        ...prev,
        ...(prompt ? [prompt] : []),
        { localId: replyId, kind: "assistant", segments: [], sources: [], streaming: true },
      ]);
      if ("message" in turn) {
        consume(turn.message);
        releasePhotos(turn.photos ?? []);
      }

      const update = (fn: (m: Extract<CoachMessage, { kind: "assistant" }>) => CoachMessage) =>
        setMessages((prev) => prev.map((m) => (m.localId === replyId && m.kind === "assistant" ? fn(m) : m)));
      let received = false;
      let blocks = 0;
      let settled = false;
      const controller = new AbortController();
      abortRef.current = controller;

      const undo = () => {
        setMessages((prev) => prev.filter((m) => m.localId !== replyId && m.localId !== promptId));
        if ("message" in turn) {
          returnIfEmpty(turn.message);
          restorePhotos(turn.photos ?? []);
        }
      };
      const finish = () => {
        settled = true;
        abortRef.current = null;
        busyRef.current = false;
        update((m) => ({ ...m, streaming: false }));
        setBusy(false);
        setStatus(null);
        setRejoining(false);
        if (blocks > 0) void resync();
      };
      const fail = (message: string, code?: string) => {
        if (code === "conflict" && isOpening(turn)) {
          settled = true;
          void openingConflict(conversationRef.current, turn).then((conflict) => {
            undo();
            setFailure(conflict);
            finish();
          });
          return;
        }
        if (!received) undo();
        // Already done (a reload resent an event): nothing to show.
        if (code !== "conflict") setFailure(failureFor(code, message, turn));
        finish();
      };

      // Shows the reply Polya saved for this turn, if there is one.
      const recover = async (forMs: number) => {
        const thread = conversationRef.current;
        if (!thread) return false;
        const reply = await findSavedReply({
          look: () => newestMessages(thread, controller.signal),
          asked: "message" in turn ? turn.message : null,
          known: knownReplies.current,
          forMs,
          signal: controller.signal,
        });
        if (!reply || controller.signal.aborted) return false;
        const [saved] = toCoachMessages([reply]);
        if (saved?.kind !== "assistant") return false;
        for (const segment of saved.segments) {
          if (segment.type !== "block") continue;
          blocks++;
          setRail((current) => applyCoachBlock(current, segment.block));
        }
        update((m) => ({ ...saved, localId: m.localId }));
        finish();
        return true;
      };

      // A reply that finished after the last try gave up is shown, not asked for twice.
      if (again && await recover(0)) return;

      let opened = false;
      try {
        await streamCoach(
          {
            exam_id: exam.id,
            conversation_id: conversationRef.current ?? undefined,
            client_today: localToday(),
            ...("message" in turn
              ? {
                message: turn.message,
                ...(turn.photos?.length ? { images: turn.photos.map((photo) => photo.path) } : {}),
              }
              : { event: turn.event }),
          },
          {
            onSources: ({ sources, conversation_id }) => {
              opened = true;
              conversationRef.current = conversation_id;
              setConversationId(conversation_id);
              update((m) => ({ ...m, sources }));
            },
            onStatus: (state) => setStatus(state),
            onDelta: (text) => {
              received = true;
              setStatus(null);
              update((m) => ({ ...m, segments: appendDelta(m.segments, text) }));
            },
            onBlock: (block) => {
              received = true;
              blocks++;
              setStatus(null);
              update((m) => ({ ...m, segments: appendBlock(m.segments, block) }));
              setRail((current) => applyCoachBlock(current, block));
            },
            onVisualPending: (index) => {
              received = true;
              setStatus(null);
              update((m) => ({ ...m, segments: appendVisualPending(m.segments, index) }));
            },
            onVisual: (index, spec) => update((m) => ({ ...m, segments: settleVisual(m.segments, index, spec) })),
            onVisualError: (index) => update((m) => ({ ...m, segments: dropVisual(m.segments, index) })),
            onDone: ({ message_id }) => {
              if (message_id) update((m) => ({ ...m, messageId: message_id }));
              if (!settled) finish();
            },
            onError: (message, code) => {
              if (!settled) fail(message, code);
            },
          },
          controller.signal,
        );
      } catch {
        // Cut off or stopped, the same as a stream that ends early.
      }
      if (settled) return;
      if (opened && !controller.signal.aborted) {
        setRejoining(true);
        if (await recover(FINISHING_MS)) return;
      }
      if (!controller.signal.aborted) {
        fail("Polya couldn't answer just now.");
        return;
      }
      // Stopped: keep what arrived; stopped before anything, undo the turn.
      if (!received) {
        undo();
        if (isOpening(turn)) setFailure({ message: "You stopped Polya before it started.", canRetry: true, turn });
      }
      finish();
    },
    [exam.id, resync, releasePhotos, restorePhotos, consume, returnIfEmpty],
  );

  // Answers that arrive mid-turn wait their turn, in order.
  useEffect(() => {
    if (busy || queue.current.length === 0) return;
    const timer = setTimeout(() => {
      const next = queue.current.shift();
      if (next) void runTurn(next);
    }, 0);
    return () => clearTimeout(timer);
  }, [busy, runTurn]);

  // Leaving the page mid-answer stops the stream (the server still saves it).
  useEffect(() => () => abortRef.current?.abort(), []);

  // First visit: map the exam's topics if there are none, then open the coach.
  // Back from a mock exam: go over it. Deferred a tick so Strict Mode's
  // mount-unmount-mount sends each exactly once.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (started.current) return;
      started.current = true;
      const turns: Turn[] = [];
      // An opening that failed leaves a conversation with nothing in it: open again.
      if (props.initialMessages.length === 0) turns.push({ event: { kind: "open" }, label: null });
      const review = props.reviewMockId ? props.mocks.find((m) => m.id === props.reviewMockId) : null;
      if (review && review.status === "submitted") {
        turns.push({
          event: { kind: "mock_submitted", mock_id: review.id },
          label: `You handed in ${review.title}${review.score !== null ? ` · ${Math.round(review.score * 100)}%` : ""}`,
        });
      }
      if (props.reviewMockId || props.startReview || props.startTopicId) window.history.replaceState(window.history.state, "", window.location.pathname);
      void (async () => {
        if (turns[0] && "event" in turns[0] && turns[0].event.kind === "open" && props.topics.length === 0) {
          setSuggesting(true);
          try {
            const result = await invokeFunction<{ topics: TopicRow[] }>("polya-study", { action: "propose_topics", exam_id: props.exam.id });
            setRail((current) => ({ ...current, topics: result.topics }));
          } catch (err) {
            // The coach still opens; it teaches from the scope note and suggests topics.
            if (!(err instanceof FunctionError && err.code === "conflict")) console.warn("[polya] topic suggestion failed:", err);
          } finally {
            setSuggesting(false);
          }
        }
        for (const turn of turns) void runTurn(turn);
      })();
    }, 0);
    return () => clearTimeout(timer);
    // Runs once, on the props the page loaded with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- scrolling: follow the stream only when the reader is at the bottom ---------
  useEffect(() => {
    // A failure is said below the reply, so go down to it.
    if (nearBottom.current && !targetFound) follow(scrollRef.current, replying.current && !failure);
  }, [messages, failure, status, practice, drill, choosing, today, mathReady, targetFound]);

  useEffect(() => {
    if (!targetFound) return;
    const frame = requestAnimationFrame(() => {
      const item = document.getElementById("found-message");
      const pane = scrollRef.current;
      if (!item || !pane) return;
      item.focus({ preventScroll: true });
      pane.scrollTop += item.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16;
    });
    return () => cancelAnimationFrame(frame);
  }, [targetFound, mathReady]);

  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [input, practice, drill, choosing, inputRef]);

  const onGraded = useCallback(
    (question: CoachQuestion, graded: GradedAttempt, responses: PartResponse[]) => {
      setCards((current) => ({ ...current, [question.id]: { graded, responses } }));
      const topicIds = graded.topic_ids ?? question.topic_ids ?? [];
      if (topicIds[0]) {
        setAttempts((current) => [
          {
            id: graded.attempt_id ?? undefined,
            question_id: question.id,
            topic_id: topicIds[0]!,
            topic_ids: topicIds,
            score: graded.score,
            all_correct: graded.all_correct,
            created_at: graded.created_at ?? new Date().toISOString(),
          },
          ...current,
        ]);
      }
      setNow(Date.now());
      if (graded.attempt_id) {
        void runTurn({
          event: { kind: "attempt", attempt_id: graded.attempt_id },
          label: `You answered a question · ${scoreLabel(question.parts, graded.results)}`,
        });
      }
    },
    [runTurn],
  );

  const openSource = useCallback(
    (source: TutorSource) => {
      if (wide) {
        setOverride({ kind: "source", source });
      } else {
        setSheet(null);
        setSheetSource(source);
      }
    },
    [wide],
  );

  const onCite = useCallback(
    (messageId: string, n: number) => {
      const message = messages.find((m) => m.localId === messageId);
      if (!message || message.kind !== "assistant") return;
      const source = message.sources.find((s) => s.n === n);
      if (!source) return;
      setActiveCitation({ messageId, n });
      setSourcesFor(messageId);
      openSource(source);
    },
    [messages, openSource],
  );

  const openDetails = useCallback(() => {
    if (wide) setOverride({ kind: "details" });
    else setSheet("details");
  }, [wide]);

  // Closing the details or a source takes its Back button away with it.
  const focusTab = () => requestAnimationFrame(() => {
    if (document.activeElement === document.body) document.getElementById(`coach-tab-${tab}`)?.focus();
  });

  const onTogglePlan = useCallback(
    (itemId: string, done: boolean) => {
      const show = (shown: boolean) =>
        setRail((current) => (current.plan ? { ...current, plan: togglePlanItem(current.plan, itemId, shown) } : current));
      tickTask(exam.id, itemId, done, show).catch((err) => setNotice(userMessage(err)));
    },
    [exam.id],
  );

  const onMockBuilt = useCallback((mockId: string, state: BuildState) => {
    setRail((current) => ({
      ...current,
      mocks: current.mocks.map((m) => (m.id === mockId ? { ...m, status: state.status } : m)),
    }));
    // A completed build only returns the count. Wait for the full list of
    // reserved questions before offering a set from the bank again.
    if (state.status === "ready") {
      setMocksAvailable(false);
      void resync();
    }
  }, [resync]);

  const onClearError = useCallback(
    async (id: string) => {
      const before = rail.errors;
      setRail((current) => ({ ...current, errors: current.errors.filter((e) => e.id !== id) }));
      const { error } = await openDatabase()
        .then((db) => db.from("polya_study_errors").delete().eq("id", id))
        .catch((error: unknown) => ({ error }));
      if (error) {
        setRail((current) => ({ ...current, errors: before }));
        setNotice(userMessage(error));
      }
    },
    [rail.errors],
  );

  const send = useCallback(
    (text: string, attached: ChatPhoto[] = []) => {
      const trimmed = text.trim();
      if ((!trimmed && attached.length === 0) || busyRef.current) return;
      void runTurn({ message: trimmed, ...(attached.length > 0 ? { photos: attached } : {}) });
    },
    [runTurn],
  );

  // The message box's own send: what's typed plus any photos, once they've finished adding.
  const submitTyped = () => {
    if (photos.uploading) return;
    send(input, photos.ready);
  };

  // A photo taken out of the box since the turn failed isn't sent again.
  const withPhotosLeft = (turn: Turn): Turn =>
    "message" in turn ? { ...turn, photos: photosLeft(turn.photos, photos.ready) } : turn;

  async function suggestTopics() {
    setSuggesting(true);
    setNotice(null);
    try {
      const result = await invokeFunction<{ topics: TopicRow[] }>("polya-study", { action: "propose_topics", exam_id: exam.id });
      setRail((current) => ({ ...current, topics: result.topics }));
    } catch (err) {
      setNotice(err instanceof FunctionError && err.code === "busy" ? AI_BUSY_POLYA_STUDY : userMessage(err));
    } finally {
      setSuggesting(false);
    }
  }

  const stages = useMemo(() => stagesByTopic(rail.topics, attempts, now), [rail.topics, attempts, now]);
  const progress = useMemo(() => progressByTopic(rail.topics, attempts), [rail.topics, attempts]);
  const tracker: TrackerTopic[] = rail.topics.map((t) => {
    const info = stages.get(t.id);
    return {
      id: t.id,
      title: t.title,
      stage: info?.stage ?? "not_started",
      accuracy: info?.progress.accuracy ?? null,
      attempts: info?.progress.attempts ?? 0,
    };
  });
  const errors = useMemo(() => errorStatus(rail.errors, attempts), [rail.errors, attempts]);
  const ready = tracker.filter((t) => t.stage === "exam_ready").length;
  const { ids: reserved, known } = useMemo(() => reservedQuestions(rail.mocks), [rail.mocks]);
  const openMock = rail.mocks.find((m) => m.status !== "submitted");
  const reservationsKnown = mocksAvailable && known;
  const review = useMemo(
    () => reservationsKnown ? reviewQueue({ topics: rail.topics, questions, attempts, reservedIds: reserved, now }) : null,
    [reservationsKnown, rail.topics, questions, attempts, reserved, now],
  );
  const due = review?.due ?? [];
  // A tab left open overnight should show the next due question without a reload.
  const reviewVisible = tab === "mistakes" && !practice && !drill && !choosing && (wide || sheet === "rail");
  useEffect(() => {
    if (!reviewVisible || !returningToReview.current) return;
    // The mobile sheet takes initial focus as it opens. Move to the active
    // tab once it has mounted so keyboard users can reach the updated queue.
    const frame = requestAnimationFrame(() => {
      returningToReview.current = false;
      document.getElementById("coach-tab-mistakes")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [reviewVisible]);
  useEffect(() => {
    if (!reviewVisible || !review?.later.length) return;
    const refresh = () => setNow(Date.now());
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reviewVisible, review?.later.length]);
  const replies = busy ? [] : latestReplies(messages);
  const planKey = latestPlanKey(messages);
  const when = today ? examDateLabel(exam.exam_date, new Date(`${today}T00:00:00`)) : null;
  const daysLeft = today ? daysUntil(exam.exam_date, today) : null;
  const step = today
    ? nextStep({
      exam: { exam_date: exam.exam_date, plan: rail.plan },
      today,
      topics: rail.topics,
      attempts,
      due: { count: due.length, first: shortReview(due).length },
      mocks: rail.mocks,
      files: props.files,
    })
    : null;

  const sourcesMessage = (() => {
    const chosen = sourcesFor ? messages.find((m) => m.localId === sourcesFor) : null;
    if (chosen && chosen.kind === "assistant") return chosen;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (m.kind === "assistant" && m.sources.length > 0) return m;
    }
    return null;
  })();

  const shared: Shared = useMemo(
    () => ({
      courseId,
      examId: exam.id,
      conversationId,
      today,
      cards,
      topicTitle,
      mocks: rail.mocks,
      latestPlanKey: planKey,
      plan: rail.plan,
      onCite,
      onGraded,
      onOpenSource: openSource,
      onOpenFile: (sourceId: string, title: string) => openSource(fileSource(sourceId, title)),
      onAddMaterials: openDetails,
      onAsk: send,
      busy,
      onTogglePlan,
      onMockBuilt,
    }),
    [courseId, exam.id, conversationId, today, cards, topicTitle, rail.mocks, rail.plan, planKey, onCite, onGraded, openSource, openDetails, send, busy, onTogglePlan, onMockBuilt],
  );

  const details = (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <div className="flex items-baseline gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">This exam</span>
          <button type="button" onClick={() => setEditingExam((on) => !on)} className="ml-auto cursor-pointer text-[12px] text-ink3 underline hover:text-ink">
            {editingExam ? "Close" : "Edit details"}
          </button>
        </div>
        {editingExam ? (
          <ExamForm
            courseId={courseId}
            files={props.files}
            exam={exam}
            onSaved={(saved) => {
              setExam((current) => ({ ...current, ...saved }));
              setEditingExam(false);
            }}
            onCancel={() => setEditingExam(false)}
          />
        ) : (
          <p className="m-0 text-[12.5px] leading-[1.6] text-ink2">
            {exam.scope_note?.trim() ? exam.scope_note.slice(0, 280) : "Add what the instructor said the exam covers, so Polya can focus on it."}
          </p>
        )}
      </section>
      {rail.topics.length === 0 ? (
        <button type="button" onClick={() => void suggestTopics()} disabled={suggesting} className="button-secondary h-9 cursor-pointer self-start text-[12.5px] disabled:opacity-60">
          {suggesting ? "Reading your course…" : "Suggest topics"}
        </button>
      ) : null}
      <TopicMap
        examId={exam.id}
        topics={rail.topics}
        progress={progress}
        onChange={(edit) => setRail((current) => ({ ...current, topics: edit(current.topics) }))}
        onPractice={(topicId) => {
          setOverride(null);
          setSheet(null);
          setDrill({ topicId });
        }}
        badge={(topic) => <StageBadge stage={stages.get(topic.id)?.stage ?? "not_started"} />}
      />
      <ExamFiles examId={exam.id} files={props.files} marks={marks} onChange={setMarks} />
      <MaterialUpload courseId={courseId} files={props.files} />
      {conversationId ? (
        <Link href={`/app/courses/${courseId}/usage?c=${conversationId}`} prefetch={false}
          className="text-[12.5px] font-semibold text-accent-ink hover:underline">
          Print how you used Polya for this exam
        </Link>
      ) : null}
    </div>
  );

  const askForMock = () => {
    setChoosing(false);
    setSheet(null);
    send("I'd like a timed mock exam.");
  };
  const mockHref = (id: string) => `/app/courses/${courseId}/study/${exam.id}/mock/${id}`;
  const mockAction = !openMock ? (
    <button type="button" onClick={askForMock} disabled={busy} className="button-secondary min-h-9 cursor-pointer text-[12.5px] disabled:opacity-50">
      Set up a timed mock exam
    </button>
  ) : openMock.status === "building" ? (
    <p className="m-0 text-[12.5px] text-ink2">Your mock exam is being written.</p>
  ) : (
    <Link href={mockHref(openMock.id)} className="button-secondary min-h-9 text-[12.5px]">
      {openMock.status === "in_progress" ? "Resume" : "Start"} {openMock.title}
    </Link>
  );

  const railProps = {
    tab,
    onDetails: openDetails,
    onTab: (next: RailTab) => {
      setNow(Date.now());
      setTab(next);
    },
    details,
    courseId,
    exam: { id: exam.id, title: exam.title, exam_date: exam.exam_date, plan: rail.plan },
    today,
    review: !review ? (
      <p role="status" className="m-0 text-[12.5px] leading-relaxed text-ink2">
        {mocksAvailable
          ? "Review will be available once your mock exam is ready."
          : "Polya couldn’t check which questions are reserved for your mock exam. Reload to try again."}
      </p>
    ) : (review.due.length || review.later.length || review.corrected.length) ? (
      <ReviewQueue
        courseId={courseId}
        queue={review}
        onOpenSource={openSource}
        now={now}
        busy={busy}
        onStart={(rows) => {
          setSheet(null);
          setPractice(reviewPractice(rows));
        }}
      />
    ) : null,
    dueCount: due.length,
    onTogglePlan,
    onAsk: send,
    busy,
    tracker,
    onDrill: (topicId: string) => {
      setSheet(null);
      setDrill({ topicId });
    },
    mocks: rail.mocks,
    mockAction,
    errors,
    topicTitle,
    onClearError: (id: string) => void onClearError(id),
    sources: sourcesMessage?.sources ?? [],
    activeCitation: activeCitation?.messageId === sourcesMessage?.localId ? activeCitation?.n ?? null : null,
    onSelectSource: (n: number) => sourcesMessage && onCite(sourcesMessage.localId, n),
  };

  function openPractice() {
    const at = Date.now();
    setNow(at);
    const { reviewBudget, newBudget } = quickPractice({
      topics: rail.topics, questions: reservationsKnown ? questions : [], attempts, reservedIds: reserved, now: at, minutes: PRACTICE_MINUTES[0],
    });
    // With no saved questions there's nothing to choose: practice writes them one at a time.
    if (reviewBudget || newBudget) setChoosing(true);
    else setDrill({ topicId: null });
  }

  function startStep(chosen: NextStep) {
    switch (chosen.kind) {
      case "topics":
        return void suggestTopics();
      case "retry":
        setTab("mistakes");
        return setPractice(reviewPractice(shortReview(due)));
      case "plan":
        return send(`Let’s do this from today’s plan: ${chosen.task.text}`);
      case "new_mock":
        return askForMock();
      case "topic":
        return setDrill({ topicId: chosen.topicId });
      case "mixed":
        return openPractice();
    }
  }

  function leavePractice() {
    setChoosing(false);
    setDrill(null);
    setPractice(null);
    setNow(Date.now());
    requestAnimationFrame(() => practiceButton.current?.focus());
  }

  const stepProps = {
    courseId, examId: exam.id, busy, suggesting,
    onMarkDone: (taskId: string) => onTogglePlan(taskId, true),
  };
  const startAfterPractice = (chosen: NextStep) => {
    leavePractice();
    startStep(chosen);
  };

  function recordPractice(attempt: AttemptRow) {
    setAttempts((current) => [attempt, ...current]);
    setNow(Date.now());
  }

  function flagPractice(questionId: string) {
    setQuestions((current) => current.map((q) => (q.id === questionId ? { ...q, status: "flagged" } : q)));
  }

  const returns = daysLeft === null || daysLeft > 1;

  if (practice) {
    return (
      <PracticeSet
        key={practice.items.map((item) => item.id).join()}
        courseId={courseId}
        items={practice.items}
        timerMinutes={practice.timerMinutes}
        previousScores={practice.previousScores}
        topicTitle={topicTitle}
        from="coach"
        returns={returns}
        next={step ? <ExamStep {...stepProps} step={step} afterPractice onStart={startAfterPractice} /> : null}
        onBack={() => {
          if (!practice.previousScores || due.length === 0) {
            leavePractice();
            return;
          }
          setPractice(null);
          setNow(Date.now());
          returningToReview.current = true;
          if (!wide) setSheet("rail");
        }}
        onAttempt={recordPractice}
        onReported={flagPractice}
      />
    );
  }

  if (drill) {
    const after = stepAfterPractice(step, drill.topicId);
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PracticeSession
          key={drill.topicId ?? "mixed"}
          courseId={courseId}
          examId={exam.id}
          topics={rail.topics}
          questions={questions}
          attempts={attempts}
          topicId={drill.topicId}
          reservedIds={reserved}
          readings={props.files.filter((file) => file.askable)}
          returns={returns}
          next={after ? <ExamStep {...stepProps} step={after} afterPractice onStart={startAfterPractice} /> : null}
          onBack={leavePractice}
          onQuestionsAdded={(added) => setQuestions((current) =>
            [...added.filter(({ id }) => !current.some((question) => question.id === id)), ...current])}
          onAttempt={recordPractice}
          onReported={flagPractice}
        />
      </div>
    );
  }

  if (choosing) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <QuickPractice
          topics={rail.topics}
          questions={reservationsKnown ? questions : []}
          attempts={attempts}
          reservedIds={reserved}
          now={now}
          busy={busy}
          mockAction={mockAction}
          onStart={(items, timerMinutes) => {
            setChoosing(false);
            setPractice({ items, timerMinutes });
          }}
          onOpenEnded={() => {
            setChoosing(false);
            setDrill({ topicId: null });
          }}
          onBack={leavePractice}
        />
      </div>
    );
  }

  const opening = messages.length === 0 && suggesting;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Exam bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line-soft px-4 py-2 sm:px-7">
        <h2 className="min-w-0 truncate text-[15px]">{exam.title}</h2>
        {when ? (
          <span
            className={`shrink-0 rounded-full px-2 py-[2px] text-[11px] font-semibold ${
              daysLeft !== null && daysLeft >= 0 && daysLeft <= 3 ? "bg-amber-soft text-amber" : "bg-line-soft text-ink2"
            }`}
          >
            {when}
          </span>
        ) : null}
        {tracker.length > 0 ? (
          <span className="hidden shrink-0 text-[11.5px] text-ink3 sm:inline">
            {ready} of {tracker.length} topics exam-ready
          </span>
        ) : null}
        <div className="ml-auto flex max-w-full flex-wrap items-center gap-1.5">
          <button
            ref={practiceButton}
            type="button"
            onClick={openPractice}
            disabled={rail.topics.length === 0}
            className="button-secondary h-7 cursor-pointer rounded-md px-2.5 text-[12px] disabled:opacity-50"
          >
            Practice
          </button>
          <button
            type="button"
            onClick={() => {
              setNow(Date.now());
              setSheet("rail");
            }}
            className="button-secondary h-7 cursor-pointer rounded-md px-2.5 text-[12px] lg:hidden"
          >
            <span>Plan<span className="max-sm:sr-only"> &amp; progress</span></span>
          </button>
        </div>
      </div>

      {!today ? <div className="h-[67px] shrink-0 border-b border-line-soft" aria-hidden /> : step && !opening ? <ExamStep {...stepProps} step={step} onStart={startStep} /> : null}

      <div className="flex min-h-0 flex-1">
        <PhotoDropZone onFiles={(files) => void photos.add(files)} className="flex min-w-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              nearBottom.current = keepsFollowing(el, lastScrollTop.current, nearBottom.current);
              lastScrollTop.current = el.scrollTop;
            }}
            className="min-h-0 flex-1 overflow-y-auto px-4 pt-[26px] pb-2.5 sm:px-7"
          >
            <div className="mx-auto flex max-w-[700px] flex-col gap-[22px]">
              {messages.length === 0 && !begun ? (
                <div role="status" className="flex flex-col items-center gap-2 pt-16 text-center">
                  <p className="eyebrow">{exam.title}</p>
                  <p className="m-0 flex items-center gap-2 text-[13px] text-ink2">
                    <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent" aria-hidden />
                    {suggesting ? "Mapping out what this exam covers…" : `Looking through your course for ${exam.title}…`}
                  </p>
                </div>
              ) : null}
              <CoachThread messages={messages} busy={busy} status={status} activeCitation={activeCitation} shared={shared} target={target} />
              {target && !targetFound ? (
                <p role="status" className="m-0 rounded-lg bg-rail p-3 text-[13px] text-ink2">
                  That message is too far back to open here.
                </p>
              ) : null}
              {rejoining ? <RejoiningReply /> : null}
              {failure && !busy ? (
                <FailedReply
                  message={failure.message}
                  action={failure.action}
                  onRetry={!failure.canRetry ? undefined : (byKeyboard) => {
                    if (byKeyboard) inputRef.current?.focus();
                    if (failure.reload) window.location.reload();
                    else void runTurn(withPhotosLeft(failure.turn), true);
                  }}
                />
              ) : null}
              {notice ? (
                <p role="status" className="m-0 rounded-lg bg-rail px-3.5 py-3 text-[12.5px] text-ink2">
                  {notice}
                </p>
              ) : null}
            </div>
          </div>

          <div className="shrink-0 px-2 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] sm:px-7 sm:pb-[18px]">
            <div className="mx-auto flex max-w-[700px] flex-col gap-2">
              <QuickReplies replies={replies} disabled={busy} onPick={send} />
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  submitTyped();
                }}
                className="flex flex-col gap-[7px] rounded-[10px] border border-line bg-surface px-2.5 py-[9px] shadow-card focus-within:border-ink3"
              >
                <PhotoTray photos={photos} />
                <textarea
                  ref={attachInput}
                  value={input}
                  onChange={(event) => change(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      submitTyped();
                    }
                  }}
                  onPaste={(event) => {
                    const pasted = pastedPhotos(event);
                    if (pasted.length === 0) return;
                    event.preventDefault();
                    void photos.add(pasted);
                  }}
                  rows={1}
                  aria-label="Ask about this exam"
                  placeholder="Ask about this exam…"
                  className="max-h-[140px] min-h-[22px] resize-none border-none bg-transparent px-1 pt-1 text-[13.5px] leading-normal outline-none placeholder:text-ink3"
                />
                <div className="relative flex items-center gap-2">
                  <AddPhotoButton photos={photos} disabled={busy} />
                  <ComposerMore photos={photos} disabled={busy} extra={{
                    name: "file", label: "Add files", detail: "Formula sheets, past exams and your own notes", Icon: FileUp, onSelect: openDetails,
                  }} />
                  <SendButton
                    busy={busy}
                    disabled={(!input.trim() && photos.ready.length === 0) || photos.uploading}
                    onStop={() => abortRef.current?.abort()}
                  />
                </div>
              </form>
            </div>
          </div>
        </PhotoDropZone>

        <aside className="hidden min-h-0 w-[340px] shrink-0 flex-col border-l border-line bg-rail lg:flex">
          {wide ? <CoachRail {...railProps} override={override} onCloseOverride={() => {
            setOverride(null);
            focusTab();
          }} /> : null}
        </aside>
      </div>

      {sheet && !wide ? (
        <BottomSheet label={sheet === "details" ? "Exam details" : "Plan and progress"} onClose={() => setSheet(null)}>
          <CoachRail
            {...railProps}
            override={sheet === "details" ? { kind: "details" } : null}
            onCloseOverride={() => {
              setSheet("rail");
              focusTab();
            }}
            onClose={() => setSheet(null)}
          />
        </BottomSheet>
      ) : null}
      {sheetSource && !wide ? <SourceSheet source={sheetSource} onClose={() => setSheetSource(null)} /> : null}
    </div>
  );
}
