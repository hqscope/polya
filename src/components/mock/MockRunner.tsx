"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Keyboard } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import MathText from "@/components/MathText";
import MockPace, { type PaceSettings } from "@/components/mock/MockPace";
import MockReport from "@/components/mock/MockReport";
import PartField from "@/components/study/PartField";
import { AI_BUSY_POLYA_STUDY } from "@/lib/ai-busy";
import { FunctionError, invokeFunction } from "@/lib/functions";
import { buildMock, type BuildState } from "@/lib/mock-client";
import { mockChecklist, nextUnfinished } from "@/lib/mock-checklist";
import {
  answeredCount,
  emptyMockDraft,
  formatRemaining,
  isAnswered,
  mockDraftKey,
  otherAnswersCounted,
  parseMockDraft,
  remainingMs,
  timeUp,
  unfinishedNotice,
  warningCrossed,
  type MockDraft,
  type MockQuestion,
  type MockReview,
} from "@/lib/mock-exam";
import { emptyDraft, responsesFromDrafts, type Draft, type MockRow } from "@/lib/study";
import { openDatabase } from "@/lib/supabase/lazy";
import { userMessage } from "@/lib/user-message";

interface Props {
  courseId: string;
  examId: string;
  examTitle: string;
  userId: string;
  mock: { id: string; title: string; minutes: number; status: MockRow["status"]; questionCount: number };
  /** Minutes since the clock started, for a mock already under way. */
  minutesIn: number;
  topics: { id: string; title: string }[];
  /** A mock handed in earlier: its report and questions. */
  review: MockReview | null;
}

type Phase =
  | { kind: "building" }
  | { kind: "intro"; count: number; short: boolean }
  | { kind: "resume" }
  | { kind: "running" }
  | { kind: "report" };

interface StartResult {
  mock: { id: string; title: string; minutes: number; status: string; started_at: string | null; due_at: string | null };
  questions: MockQuestion[];
  server_now: string;
}

const FIVE_MINUTES = 5 * 60_000;
const CHECK_EVERY = 5_000;
const SUBMIT_BUSY =
  "Polya can't check your answers right now. Things are busier than usual, so try again in a little while. Your answers are saved on this device.";
const BLANK_BUSY = "Polya couldn't hand this in just now. Try again in a little while.";

function plainKey(event: KeyboardEvent) {
  return !event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229 &&
    !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

// A key can arrive after the deadline but before the next countdown tick.
function stillRunning(clock: { dueAt: string; skew: number } | null) {
  return clock !== null && remainingMs(clock.dueAt, clock.skew, Date.now()) > 0;
}

function errorText(err: unknown, busy: string): string {
  if (err instanceof FunctionError) {
    if (err.code === "busy") return busy;
    if (["rate_limited", "conflict", "slow", "unavailable"].includes(err.code)) return err.message;
  }
  return userMessage(err);
}

function initialPhase(mock: Props["mock"]): Phase {
  switch (mock.status) {
    case "building":
      return { kind: "building" };
    case "ready":
      return { kind: "intro", count: mock.questionCount, short: false };
    case "in_progress":
      return { kind: "resume" };
    case "submitted":
      return { kind: "report" };
  }
}

// A timed mock exam: wait while its questions are written and checked, start
// the clock, answer with no help, hand it in (or let the clock do it, unless
// the page is blank), then read the report.
export default function MockRunner({ courseId, examId, examTitle, userId, mock, minutesIn, topics, review: initialReview }: Props) {
  const router = useRouter();
  const baseId = useId();
  const storageKey = mockDraftKey(userId, mock.id);
  const examHref = `/app/courses/${courseId}/study/${examId}`;

  const [phase, setPhase] = useState<Phase>(() => initialPhase(mock));
  const [progress, setProgress] = useState<BuildState | null>(null);
  const [buildTry, setBuildTry] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [questions, setQuestions] = useState<MockQuestion[]>([]);
  const [draft, setDraft] = useState<MockDraft>({ answers: {}, flagged: [], current: 0 });
  const [clock, setClock] = useState<{ dueAt: string; skew: number } | null>(null);
  const [now, setNow] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [flagNotice, setFlagNotice] = useState("");
  const [pace, setPace] = useState<PaceSettings>({ open: false, reserve: 0 });
  const [handingIn, setHandingIn] = useState<"idle" | "manual" | "auto">("idle");
  const [review, setReview] = useState<MockReview | null>(initialReview);
  const [otherAnswers, setOtherAnswers] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [arriving] = useState(!initialReview);

  // Read only in handlers and timers, never while rendering.
  const scroller = useRef<HTMLDivElement>(null);
  const navigatorRef = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const draftRef = useRef(draft);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevLeft = useRef(Number.POSITIVE_INFINITY);
  const handingRef = useRef(false);
  const autoTried = useRef(false);

  useEffect(() => {
    if (phase.kind !== "building") return;
    let live = true;
    buildMock(mock.id, (state) => {
      if (live) setProgress(state);
    })
      .then((state) => {
        if (!live) return;
        if (state.status === "building") {
          setNotice("Writing questions is taking longer than usual. Try again in a moment; nothing is lost.");
        } else {
          setPhase({ kind: "intro", count: state.built, short: Boolean(state.short) });
        }
      })
      .catch((err: unknown) => {
        if (live) setNotice(errorText(err, AI_BUSY_POLYA_STUDY));
      });
    return () => {
      live = false;
    };
  }, [phase.kind, mock.id, buildTry]);

  // --- answers kept on this device -----------------------------------------
  const commit = useCallback(
    (next: MockDraft) => {
      draftRef.current = next;
      setDraft(next);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Private browsing or full storage: the answers still live in the page.
        }
      }, 300);
    },
    [storageKey],
  );

  // Leaving within the pause, by a link, a reload or closing the tab: write the
  // last change now instead of losing it.
  useEffect(() => {
    const saveNow = () => {
      if (!saveTimer.current) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(draftRef.current));
      } catch {
        // Storage unavailable: nothing more to do.
      }
    };
    window.addEventListener("pagehide", saveNow);
    return () => {
      window.removeEventListener("pagehide", saveNow);
      saveNow();
    };
  }, [storageKey]);

  // --- the clock ----------------------------------------------------------------
  async function begin() {
    setStarting(true);
    setNotice(null);
    try {
      const result = await invokeFunction<StartResult>("polya-study", { action: "start_mock", mock_id: mock.id });
      if (!result.mock.due_at) throw new Error("no due time");
      const t = Date.now();
      const skew = Date.parse(result.server_now) - t;
      let saved = emptyMockDraft(result.questions);
      try {
        saved = parseMockDraft(window.localStorage.getItem(storageKey), result.questions);
      } catch {
        // Storage unavailable: start from blank answers.
      }
      draftRef.current = saved;
      prevLeft.current = remainingMs(result.mock.due_at, skew, t);
      autoTried.current = false;
      setQuestions(result.questions);
      setDraft(saved);
      setClock({ dueAt: result.mock.due_at, skew });
      setNow(t);
      setPhase({ kind: "running" });
    } catch (err) {
      setNotice(errorText(err, AI_BUSY_POLYA_STUDY));
      // Handed in on another device: its report is on the page's next load.
      if (err instanceof FunctionError && err.code === "conflict") router.refresh();
    } finally {
      setStarting(false);
    }
  }

  const handIn = useCallback(
    async (auto: boolean) => {
      if (handingRef.current) return;
      handingRef.current = true;
      setHandingIn(auto ? "auto" : "manual");
      setNotice(null);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const current = draftRef.current;
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(current));
      } catch {
        // Nothing to do: the answers are still in the page.
      }
      try {
        const result = await invokeFunction<MockReview>("polya-study", {
          action: "submit_mock",
          mock_id: mock.id,
          answers: questions.map((q) => ({
            question_id: q.id,
            responses: responsesFromDrafts(q.parts, current.answers[q.id] ?? q.parts.map(() => emptyDraft())),
          })),
        });
        try {
          window.localStorage.removeItem(storageKey);
        } catch {
          // Leftover answers are harmless; they're ignored once handed in.
        }
        setOtherAnswers(otherAnswersCounted(questions, current, result.questions));
        setReview(result);
        setPhase({ kind: "report" });
      } catch (err) {
        handingRef.current = false;
        setHandingIn("idle");
        setNotice(errorText(err, timeUp(questions, current, 0) === "ask" ? BLANK_BUSY : SUBMIT_BUSY));
        scroller.current?.scrollTo({ top: 0 });
      }
    },
    [mock.id, questions, storageKey],
  );

  useEffect(() => {
    if (phase.kind !== "running" || !clock) return;
    const tick = () => {
      const t = Date.now();
      const left = remainingMs(clock.dueAt, clock.skew, t);
      const warning = warningCrossed(prevLeft.current, left);
      prevLeft.current = left;
      setNow(t);
      if (warning) setAnnouncement(warning);
      if (!autoTried.current && timeUp(questions, draftRef.current, left) === "hand_in") {
        autoTried.current = true;
        void handIn(true);
      }
    };
    const timer = setInterval(tick, 1000);
    // Background tabs slow timers down; catch up the moment the page is back.
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    // Time ran out with no connection: hand the answers in once it's back.
    const onOnline = () => {
      autoTried.current = false;
      tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [phase.kind, clock, handIn, questions]);

  const left = clock ? remainingMs(clock.dueAt, clock.skew, now) : 0;
  const asking = phase.kind === "running" && !initialReview && timeUp(questions, draft, left) === "ask";

  // The other device's report opens here as soon as it's handed in there.
  useEffect(() => {
    if (!asking) return;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const supabase = await openDatabase();
      const { data } = await supabase.from("polya_mock_exams").select("status").eq("id", mock.id).maybeSingle();
      if (data?.status === "submitted") router.refresh();
    };
    const look = () => void check().catch(() => {});
    look();
    const timer = setInterval(look, CHECK_EVERY);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [asking, mock.id, router]);

  const index = Math.min(draft.current, Math.max(0, questions.length - 1));

  // Keep focus in the question navigator on arrow keys. Moving from the
  // checklist or the foot of a long question should land at the next title.
  useEffect(() => {
    if (phase.kind !== "running") return;
    scroller.current?.scrollTo({ top: 0 });
    const active = navigatorRef.current?.querySelector<HTMLButtonElement>('[aria-current="step"]');
    active?.scrollIntoView({ inline: "nearest", block: "nearest" });
    if (active && navigatorRef.current?.contains(document.activeElement)) active.focus();
    else heading.current?.focus({ preventScroll: true });
  }, [index, reviewing, phase.kind, asking, waiting]);

  const shown = review ?? initialReview;
  if (phase.kind === "report" || shown) {
    return shown ? (
      <MockReport key={mock.id} courseId={courseId} examId={examId} mockId={mock.id} title={mock.title}
        minutes={mock.minutes} review={shown} topics={topics} initialFlags={draft.flagged}
        otherAnswers={otherAnswers} arriving={arriving} />
    ) : (
      <Centered>
        <h2 className="text-[19px]">{mock.title}</h2>
        <p className="m-0 text-[13px] leading-[1.65] text-ink2">
          This mock exam was handed in, but its report couldn&apos;t be loaded just now. Refresh the page to try again.
        </p>
        <Link href={examHref} className="button-secondary h-9 self-start px-4 text-[13px]">
          Back to the exam
        </Link>
      </Centered>
    );
  }

  // --- before the clock starts --------------------------------------------------
  if (phase.kind !== "running") {
    return (
      <Centered>
        <p className="eyebrow m-0">Mock exam · {examTitle}</p>
        <h2 className="text-[21px]">{mock.title}</h2>

        {phase.kind === "building" ? (
          <div role="status" className="flex items-center gap-3 rounded-[10px] border border-line-soft bg-rail px-4 py-5">
            <span className="flex gap-1" aria-hidden>
              <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent" />
              <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent [animation-delay:300ms]" />
            </span>
            <span className="text-[13px] text-ink2">
              Writing your questions
              {progress && progress.total > 0 ? `… ${progress.built} of ${progress.total}` : "…"} Every answer is
              checked twice, so this can take a few minutes. You can leave and come back.
            </span>
          </div>
        ) : null}

        {phase.kind === "intro" ? (
          <>
            <p className="m-0 text-[13px] text-ink2">
              {mock.minutes} min · {phase.count} question{phase.count === 1 ? "" : "s"}
            </p>
            {phase.short ? (
              <p className="m-0 rounded-lg bg-rail px-3.5 py-3 text-[12.5px] text-ink2">
                This mock has fewer questions than planned: Polya wrote as many as it could check today.
              </p>
            ) : null}
            <p className="m-0 text-[13.5px] leading-[1.7] text-ink2">
              No hints, no answers, no checking until you hand it in, like the real thing. The clock keeps running if
              you leave this page.
            </p>
            {phase.count > 0 ? (
              <MockPace planning leftMs={mock.minutes * 60_000} unfinished={phase.count} settings={pace} onChange={setPace} />
            ) : null}
            <button
              type="button"
              onClick={() => void begin()}
              disabled={starting}
              className="button-primary h-10 cursor-pointer self-start px-5 disabled:opacity-60"
            >
              {starting ? "Starting…" : "Start the clock"}
            </button>
          </>
        ) : null}

        {phase.kind === "resume" ? (
          <>
            <p className="m-0 text-[13.5px] leading-[1.7] text-ink2">
              You&apos;re {minutesIn} minute{minutesIn === 1 ? "" : "s"} in. The clock kept running while you were away.
            </p>
            <button
              type="button"
              onClick={() => void begin()}
              disabled={starting}
              className="button-primary h-10 cursor-pointer self-start px-5 disabled:opacity-60"
            >
              {starting ? "Opening…" : "Pick up where you left off"}
            </button>
          </>
        ) : null}

        {notice ? (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-rail px-3.5 py-3 text-[12.5px] text-ink2">
            <span className="min-w-0 flex-1">{notice}</span>
            {phase.kind === "building" ? (
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setBuildTry((n) => n + 1);
                }}
                className="button-secondary h-8 cursor-pointer text-[12.5px]"
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : null}

        <Link href={examHref} className="tap inline-flex items-center self-start text-[12.5px] text-ink3 underline hover:text-ink">
          Back to the exam
        </Link>
      </Centered>
    );
  }

  if (asking) {
    const sending = handingIn !== "idle";
    return (
      <Centered>
        <p className="eyebrow m-0">{mock.title}</p>
        <h2 ref={heading} tabIndex={-1} className="text-[21px] outline-none">Time&apos;s up</h2>
        <p role="status" className="m-0 text-[13.5px] leading-[1.7] text-ink2">
          {waiting
            ? "Open this mock on your other device and it hands in the answers there. Keep this page open and the report shows up here."
            : "There are no answers on this device. If you worked on another one, use that. Only the first copy handed in counts."}
        </p>
        {notice ? <p role="alert" className="m-0 rounded-lg bg-rail px-3.5 py-3 text-[12.5px] text-ink2">{notice}</p> : null}
        <div className="flex flex-wrap gap-2">
          {waiting ? null : (
            <button type="button" onClick={() => setWaiting(true)} disabled={sending} className="button-primary cursor-pointer disabled:opacity-60">
              Use my other device
            </button>
          )}
          <button type="button" onClick={() => void handIn(false)} disabled={sending} className="button-secondary cursor-pointer disabled:opacity-60">
            {sending ? "Handing in…" : "Hand in blank"}
          </button>
        </div>
      </Centered>
    );
  }

  // --- running ------------------------------------------------------------------
  const question = questions[index];
  const drafts: Draft[] = question ? draft.answers[question.id] ?? question.parts.map(() => emptyDraft()) : [];
  const flagged = question ? draft.flagged.includes(question.id) : false;
  const locked = handingIn !== "idle";
  const canNavigate = Boolean(question) && !locked && !reviewing && left > 0;
  const keysOn = canNavigate && shortcuts;
  const unfinished = canNavigate ? nextUnfinished(questions, draft) : null;
  const checklist = reviewing ? mockChecklist(questions, draft) : [];
  const answered = answeredCount(questions, draft);

  const goTo = (i: number) => {
    if (locked || i < 0 || i >= questions.length) return;
    setFlagNotice("");
    setReviewing(false);
    commit({ ...draftRef.current, current: i });
  };
  const updatePart = (partIndex: number, patch: Partial<Draft>) => {
    if (!question) return;
    const base = draftRef.current;
    const list = base.answers[question.id] ?? question.parts.map(() => emptyDraft());
    commit({
      ...base,
      answers: { ...base.answers, [question.id]: list.map((d, i) => (i === partIndex ? { ...d, ...patch } : d)) },
    });
  };
  const toggleFlag = () => {
    if (!question) return;
    const base = draftRef.current;
    commit({
      ...base,
      flagged: base.flagged.includes(question.id) ? base.flagged.filter((id) => id !== question.id) : [...base.flagged, question.id],
    });
  };

  // Scope letter keys to the heading and exam controls. Native answer
  // fields, the pace selector, and controls outside this runner keep their keys.
  const onShortcut = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!keysOn || !plainKey(event) || event.repeat || handingRef.current || !stillRunning(clock)) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.isContentEditable ||
      (target !== heading.current && !target.matches("button[data-mock-key]") && !navigatorRef.current?.contains(target))) return;
    switch (event.key.toLowerCase()) {
      case "p": goTo(index - 1); break;
      case "n": goTo(index + 1); break;
      case "u": if (unfinished !== null) goTo(unfinished); break;
      case "f":
        toggleFlag();
        setFlagNotice(`Question ${index + 1} ${flagged ? "unflagged" : "flagged for review"}.`);
        break;
      default: return;
    }
    event.preventDefault();
  };

  return (
    <div data-mock-running className="flex min-h-0 flex-1 flex-col" onKeyDown={onShortcut}>
      <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <h1 className="m-0 min-w-0 flex-1 truncate text-[13.5px] font-semibold tracking-normal">{mock.title}</h1>
        <span
          role="timer"
          aria-label="Time left"
          className={`shrink-0 rounded-md px-2.5 py-1 font-mono text-[13px] tabular-nums ${
            left <= FIVE_MINUTES ? "bg-amber-soft text-amber" : "bg-rail text-ink2"
          }`}
        >
          {formatRemaining(left)}
        </span>
        {reviewing ? null : (
          <button
            type="button"
            onClick={() => setReviewing(true)}
            disabled={locked}
            className="button-primary h-8 shrink-0 cursor-pointer px-3.5 text-[12.5px] disabled:opacity-60"
          >
            Review &amp; finish
          </button>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav
          ref={navigatorRef}
          aria-label="Questions"
          className={`${reviewing ? "hidden lg:flex" : "flex"} shrink-0 gap-1.5 overflow-x-auto border-b border-line-soft bg-rail px-4 py-2.5 lg:w-[200px] lg:flex-col lg:overflow-x-visible lg:overflow-y-auto lg:border-r lg:border-b-0 lg:px-3 lg:py-4`}
        >
          <span className="hidden px-1 pb-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3 lg:block">
            {answered} of {questions.length} answered
          </span>
          {questions.map((q, i) => {
            const complete = isAnswered(q, draft);
            const isFlagged = draft.flagged.includes(q.id);
            const label = `Question ${i + 1}${complete ? ", answered" : ""}${isFlagged ? ", flagged" : ""}`;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => goTo(i)}
                aria-label={label}
                onKeyDown={(event) => {
                  if (!plainKey(event)) return;
                  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                    event.preventDefault();
                    goTo(i + 1);
                  } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                    event.preventDefault();
                    goTo(i - 1);
                  }
                }}
                disabled={locked}
                aria-current={!reviewing && i === index ? "step" : undefined}
                className={`flex h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 text-[12.5px] lg:justify-start lg:px-2.5 ${
                  !reviewing && i === index
                    ? "border-accent bg-accent-soft font-semibold text-accent-ink"
                    : complete
                    ? "border-line bg-surface text-ink"
                    : "border-line-soft text-ink3 hover:border-ink3"
                }`}
              >
                <span className="font-mono">{i + 1}</span>
                <span className="hidden lg:inline">{complete ? "Answered" : "Not yet"}</span>
                {isFlagged ? (
                  <span aria-hidden className="text-amber">
                    ⚑
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[680px] flex-col gap-5 px-5 pt-6 pb-14 sm:px-8">
            {handingIn === "auto" || (left <= 0 && !locked && !notice) ? (
              <p role="status" className="m-0 rounded-lg bg-amber-soft px-3.5 py-3 text-[12.5px] text-amber">
                Time&apos;s up. Handing in your answers…
              </p>
            ) : null}
            {notice ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-rail px-3.5 py-3 text-[12.5px] text-ink2">
                <span className="min-w-0 flex-1">{notice}</span>
                {reviewing ? null : (
                  <button type="button" onClick={() => void handIn(left <= 0)} className="button-secondary h-8 cursor-pointer text-[12.5px]">
                    Try again
                  </button>
                )}
              </div>
            ) : null}
            {!locked && !reviewing && questions.length > 0 ? (
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <MockPace leftMs={left} unfinished={questions.length - answered} settings={pace} onChange={setPace} />
                {canNavigate ? (
                  <button
                    type="button"
                    data-mock-key
                    aria-pressed={shortcuts}
                    aria-describedby={keysOn ? baseId + "-keys" : undefined}
                    onClick={(event) => {
                      // Safari leaves focus on the page after a click. Make the first key work here too.
                      if (!shortcuts) event.currentTarget.focus({ preventScroll: true });
                      setShortcuts(!shortcuts);
                      setFlagNotice("");
                    }}
                    className="hidden min-h-9 cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-ink2 hover:underline aria-pressed:text-accent-ink md:inline-flex"
                  >
                    <Keyboard size={15} aria-hidden />
                    Shortcuts{keysOn ? <span aria-hidden>on</span> : null}
                  </button>
                ) : null}
                {keysOn ? (
                  <div id={baseId + "-keys"} className="w-full rounded-lg bg-rail px-3 py-2 text-[12px] leading-relaxed text-ink2">
                    <div className="mb-1 flex flex-wrap gap-x-3 gap-y-1 text-ink [&_kbd]:rounded [&_kbd]:border [&_kbd]:border-line [&_kbd]:bg-surface [&_kbd]:px-1 [&_kbd]:font-mono">
                      <span><kbd>P</kbd> Previous</span>
                      <span><kbd>N</kbd> Next</span>
                      <span><kbd>U</kbd> Next unfinished</span>
                      <span><kbd>F</kbd> Toggle flag</span>
                    </div>
                    Use these keys on the question heading or navigation buttons.
                  </div>
                ) : null}
                <span role="status" className="sr-only">{keysOn ? flagNotice : ""}</span>
              </div>
            ) : null}
            {reviewing ? (
              <section className="flex flex-col gap-4 motion-safe:animate-fade-up">
                <div className="flex flex-col gap-1.5">
                  <h2 ref={heading} tabIndex={-1} className="text-[19px] outline-none">Before you hand it in</h2>
                  <p className="m-0 text-[13px] leading-relaxed text-ink2">
                    {answered} of {questions.length} answered. {unfinishedNotice(questions, draft)} The clock is still running.
                  </p>
                </div>
                {checklist.length ? (
                  <ol className="m-0 flex list-none flex-col rounded-[10px] border border-line bg-surface p-1.5 shadow-card">
                    {checklist.map((item) => (
                      <li key={item.index} className="border-b border-line-soft last:border-b-0">
                        <button
                          type="button"
                          onClick={() => goTo(item.index)}
                          disabled={locked}
                          className="flex min-h-11 w-full cursor-pointer flex-wrap items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-rail"
                        >
                          <span className="font-medium">Question {item.index + 1}</span>
                          {item.flagged ? <span className="rounded bg-amber-soft px-1.5 py-0.5 text-[11px] font-semibold text-amber">Flagged</span> : null}
                          <span className="ml-auto text-ink2">{item.status}</span>
                          <span aria-hidden className="text-accent-ink">→</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="m-0 rounded-md bg-accent-soft px-3.5 py-3 text-[13px] text-accent-ink">
                    Every question has an answer and none are flagged.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handIn(false)}
                    disabled={locked}
                    className="button-primary cursor-pointer disabled:opacity-60"
                  >
                    {locked ? "Handing in…" : "Hand it in"}
                  </button>
                  <button type="button" onClick={() => setReviewing(false)} disabled={locked} className="button-secondary cursor-pointer">
                    Keep working
                  </button>
                </div>
              </section>
            ) : question ? (
              <article className="flex flex-col gap-5">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 ref={heading} tabIndex={-1} className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink2 outline-none">
                    Question {index + 1} of {questions.length}
                  </h2>
                  <button
                    type="button"
                    onClick={() => { toggleFlag(); setFlagNotice(""); }}
                    data-mock-key
                    aria-keyshortcuts={keysOn ? "F" : undefined}
                    aria-pressed={flagged}
                    disabled={locked}
                    className={`ml-auto h-7 cursor-pointer rounded-md border px-2.5 text-[12px] ${
                      flagged ? "border-amber bg-amber-soft text-amber" : "border-line text-ink2 hover:border-ink3"
                    }`}
                  >
                    {flagged ? "Flagged for review" : "Flag for review"}
                  </button>
                </div>
                <div className="text-[14.5px] leading-[1.75] whitespace-pre-line text-ink">
                  <MathText text={question.stem} />
                </div>
                {question.parts.map((part, i) => (
                  <PartField
                    key={`${question.id}-${i}`}
                    part={part}
                    stem={question.stem}
                    index={i}
                    count={question.parts.length}
                    name={`${baseId}-${question.id}-p${i}`}
                    draft={drafts[i] ?? emptyDraft()}
                    onChange={(patch) => updatePart(i, patch)}
                    disabled={locked || left <= 0}
                  />
                ))}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => goTo(index - 1)}
                    data-mock-key
                    aria-keyshortcuts={keysOn ? "P" : undefined}
                    disabled={index === 0 || locked}
                    className="button-secondary h-9 cursor-pointer px-3.5 text-[12.5px] disabled:cursor-default disabled:opacity-40"
                  >
                    ← Previous
                  </button>
                  {index < questions.length - 1 ? (
                    <button type="button" onClick={() => goTo(index + 1)} disabled={locked} data-mock-key
                      aria-keyshortcuts={keysOn ? "N" : undefined}
                      className="button-secondary h-9 cursor-pointer px-3.5 text-[12.5px]">
                      Next →
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReviewing(true)}
                      disabled={locked}
                      className="button-primary h-9 cursor-pointer px-3.5 text-[12.5px] disabled:opacity-60"
                    >
                      Review &amp; finish
                    </button>
                  )}
                  {unfinished !== null ? (
                    <button
                      type="button"
                      data-mock-key
                      aria-keyshortcuts={keysOn ? "U" : undefined}
                      onClick={() => goTo(unfinished)}
                      className="min-h-10 cursor-pointer px-1 text-[12.5px] font-medium text-accent-ink hover:underline"
                    >
                      Next unfinished
                    </button>
                  ) : null}
                  <span className="ml-auto text-[11.5px] text-ink3 lg:hidden">
                    {answered} of {questions.length} answered
                  </span>
                </div>
              </article>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[560px] flex-col gap-4 px-5 pt-12 pb-14 sm:px-8">{children}</div>
    </div>
  );
}
