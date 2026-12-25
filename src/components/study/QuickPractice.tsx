"use client";

import { useMemo, useState, type ReactNode } from "react";

import { PRACTICE_MINUTES, type PracticeMinutes } from "@/lib/practice-clock";
import { quickPractice, type PracticeItem } from "@/lib/practice-set";
import type { AttemptRow, QuestionRow, TopicRow } from "@/lib/study";

interface Props {
  topics: readonly TopicRow[];
  questions: readonly QuestionRow[];
  attempts: readonly AttemptRow[];
  reservedIds: ReadonlySet<string>;
  now: number;
  busy: boolean;
  /** Start, resume or ask for a mock exam. */
  mockAction: ReactNode;
  onStart: (items: PracticeItem[], timerMinutes?: PracticeMinutes) => void;
  /** One question at a time, for as long as the student likes. */
  onOpenEnded: () => void;
  onBack: () => void;
}

export default function QuickPractice({ topics, questions, attempts, reservedIds, now, busy, mockAction, onStart, onOpenEnded, onBack }: Props) {
  const [minutes, setMinutes] = useState<PracticeMinutes>(15);
  const [timed, setTimed] = useState(false);
  const [reviewOnly, setReviewOnly] = useState(false);
  const plan = useMemo(
    () => quickPractice({ topics, questions, attempts, reservedIds, now, minutes, reviewOnly }),
    [topics, questions, attempts, reservedIds, now, minutes, reviewOnly],
  );
  const count = plan.items.length;
  const retries = plan.items.filter((q) => q.retry).length;
  const titles = new Set(plan.items.map((q) => q.hide_topic ? "Mixed practice" : topics.find((t) => t.id === q.topic_id)?.title));
  const focus = [...titles].filter(Boolean);

  // With no saved questions to make a set from, practice writes them one at a time.
  const saved = reviewOnly || plan.newBudget || plan.reviewBudget;
  const nextBudget = reviewOnly ? plan.reviewBudget : Math.min(plan.reviewBudget ?? Infinity, plan.newBudget ?? Infinity);

  return (
    <section aria-label="Practice" className="mx-auto flex w-full max-w-[460px] flex-col gap-3 px-5 pt-7 pb-14">
      <button type="button" autoFocus onClick={onBack} className="min-h-8 cursor-pointer self-start text-[12.5px] text-ink3 hover:text-ink">
        ← Back to your exam
      </button>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[17px]">Practice</h2>
        {count ? <span className="text-[11.5px] text-ink2">About {plan.minutes} min</span> : null}
      </div>
      {saved ? <>
      <div role="group" aria-label="Time available" className="flex gap-1 rounded-lg border border-line-soft bg-surface p-1">
        {PRACTICE_MINUTES.map((budget) => (
          <button
            key={budget}
            type="button"
            aria-pressed={budget === minutes}
            onClick={() => setMinutes(budget)}
            className={`min-h-8 flex-1 cursor-pointer rounded-md text-[12px] font-semibold motion-safe:transition-colors ${
              budget === minutes ? "bg-accent-soft text-accent-ink" : "text-ink2 hover:bg-rail hover:text-ink"
            }`}
          >
            {budget} min
          </button>
        ))}
      </div>
      {reviewOnly || (plan.newBudget && plan.reviewBudget) ? (
        <label className="flex min-h-8 cursor-pointer items-center gap-2 text-[12.5px] text-ink">
          <input type="checkbox" className="size-4 cursor-pointer accent-accent"
            checked={reviewOnly} onChange={(e) => setReviewOnly(e.target.checked)} />
          Only questions due for review
        </label>
      ) : null}
      <p role="status" className="m-0 text-[12.5px] leading-relaxed wrap-anywhere text-ink2">
        {count ? (
          <>
            {focus.slice(0, 2).join(" · ")}{focus.length > 2 ? ` + ${focus.length - 2} more` : ""}
            {retries ? (
              <span className="block text-amber">{retries} due for review{count > retries ? ` · ${count - retries} new` : ""}</span>
            ) : plan.reviewBudget ? (
              <span className="block">Choose {plan.reviewBudget} min to revisit a missed question.</span>
            ) : null}
          </>
        ) : nextBudget ? (
          <>Choose {nextBudget} min to {reviewOnly ? "revisit a missed question" : "fit the next question"}.</>
        ) : "No reviews fit. Clear the filter to try new questions."}
      </p>
      {count > 0 ? (
        <label className="flex min-h-8 cursor-pointer items-start gap-2 text-[12.5px] text-ink">
          <input type="checkbox" className="mt-0.5 size-4 cursor-pointer accent-accent"
            checked={timed} onChange={(e) => setTimed(e.target.checked)}
            aria-label={`Use a ${minutes}-minute timer`} />
          <span>
            Use a {minutes}-minute timer
            {timed ? <span className="mt-0.5 block text-[12px] text-ink2">Pauses when you switch tabs. Nothing is submitted automatically.</span> : null}
          </span>
        </label>
      ) : null}
      {count > 0 ? (
        <button
          type="button"
          onClick={() => onStart(plan.items, timed ? minutes : undefined)}
          disabled={busy}
          className="button-primary h-9 cursor-pointer text-[12.5px] disabled:opacity-50"
        >
          Start {count} question{count === 1 ? "" : "s"}
        </button>
      ) : null}
      </> : null}
      <button type="button" onClick={onOpenEnded} className={`${saved ? "button-secondary" : "button-primary"} min-h-9 cursor-pointer text-[12.5px]`}>
        Practice weak spots, no set length
      </button>
      {mockAction}
    </section>
  );
}
