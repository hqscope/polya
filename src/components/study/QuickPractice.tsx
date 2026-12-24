"use client";

import { useMemo, useState } from "react";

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
  onStart: (items: PracticeItem[], timerMinutes?: PracticeMinutes) => void;
}

export default function QuickPractice({ topics, questions, attempts, reservedIds, now, busy, onStart }: Props) {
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

  // Keep longer questions reachable even if nothing fits the default 15 min.
  if (!plan.newBudget && !plan.reviewBudget) return null;
  const nextBudget = reviewOnly ? plan.reviewBudget : Math.min(plan.reviewBudget ?? Infinity, plan.newBudget ?? Infinity);

  return (
    <section aria-label="Quick practice" className="mb-4 flex flex-col gap-2.5 border-b border-line pb-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[14px]">Quick practice</h3>
        {count ? <span className="text-[11.5px] text-ink2">About {plan.minutes} min</span> : null}
      </div>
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
    </section>
  );
}
