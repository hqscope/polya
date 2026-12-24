"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import PracticeClock from "@/components/study/PracticeClock";
import { ConfidencePicker, ConfidenceRecap, ConfidenceReflection } from "@/components/study/PracticeConfidence";
import PracticeRetry from "@/components/study/PracticeRetry";
import QuestionCard from "@/components/study/QuestionCard";
import ReviewSheet, { ReviewNoteButton, useReviewSheet } from "@/components/study/ReviewSheet";
import SourcePanel from "@/components/viewer/SourcePanel";
import SourceSheet from "@/components/viewer/SourceSheet";
import type { PracticeMinutes } from "@/lib/practice-clock";
import { confidenceSummary, type Confidence } from "@/lib/practice-confidence";
import { retryIds } from "@/lib/practice-retry";
import type { PracticeItem } from "@/lib/practice-set";
import { reviewScore } from "@/lib/review-queue";
import type { TutorSource } from "@/lib/sse";
import type { AttemptRow, GradedAttempt, PartResponse } from "@/lib/study";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "@/lib/use-media-query";

interface Props {
  courseId: string;
  items: readonly PracticeItem[];
  timerMinutes?: PracticeMinutes;
  previousScores?: ReadonlyMap<string, number>;
  topicTitle: (id: string) => string | null;
  from: "coach" | "mock";
  onBack: () => void;
  onAttempt?: (attempt: AttemptRow) => void;
  onReported: (id: string) => void;
}

// The same answer-first card as open-ended practice. This set is finite,
// never generates questions, and can only record ordinary practice attempts.
export default function PracticeSet({ courseId, items, timerMinutes, previousScores, topicTitle, from, onBack, onAttempt, onReported }: Props) {
  const [queue, setQueue] = useState(items);
  const [index, setIndex] = useState(0);
  const [budget, setBudget] = useState(timerMinutes);
  // Scoped to this open set. No browser storage or grading on skip.
  const [drafts, setDrafts] = useState<ReadonlyMap<string, PartResponse[]>>(new Map());
  const [predictions, setPredictions] = useState<ReadonlyMap<string, Confidence>>(new Map());
  const [filter, setFilter] = useState<"all" | "missed" | "confidence">("all");
  const [answers, setAnswers] = useState<ReadonlyMap<string, { graded: GradedAttempt; responses: PartResponse[] }>>(new Map());
  const [reported, setReported] = useState<ReadonlySet<string>>(new Set());
  const [retryId, setRetryId] = useState<string | null>(null);
  const sheet = useReviewSheet();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [viewing, setViewing] = useState<TutorSource | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstReflection = useRef<HTMLButtonElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  const closeViewer = useCallback(() => setViewing(null), []);
  const question = queue[index];
  const graded = answers.get(question?.id)?.graded ?? null;
  const skipped = items.filter((q) => !answers.has(q.id));
  const missed = items.flatMap((q, i) => answers.get(q.id)?.graded.all_correct === false
    ? [{ id: q.id, number: i + 1, topic: topicTitle(q.topic_id) }] : []);
  const right = answers.size - missed.length;
  const confidence = confidenceSummary(items, predictions, answers);
  const retries = retryIds(items, predictions, answers, reported);
  const retryIndex = retryId ? retries.indexOf(retryId) : -1;
  const retry = retryIndex < 0 ? null : items.find((item) => item.id === retryId);
  const retryKeys = retry && answers.get(retry.id)?.graded.answers;
  const backLabel = previousScores ? "Back to review queue" : from === "mock" ? "Back to your report" : "Back to your coach";
  const previous = previousScores?.get(question?.id);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [question, retry]);

  useEffect(() => {
    if (filter === "confidence") firstReflection.current?.focus();
  }, [filter]);

  function advance() {
    setViewing(null);
    setIndex((i) => i + 1);
  }

  function report(id: string) {
    setReported((current) => new Set(current).add(id));
    onReported(id);
  }

  function revisit(first: PracticeItem) {
    setViewing(null);
    setExpanded(null);
    setFilter("all");
    setBudget(undefined);
    setQueue([first, ...skipped.filter((q) => q.id !== first.id)]);
    setIndex(0);
  }

  function review(mode: "missed" | "confidence") {
    const next = mode === filter ? "all" : mode;
    setViewing(null);
    const first = next === "missed" ? missed[0]?.id : next === "confidence" ? [...confidence.revisit][0] : null;
    setExpanded(first ?? null);
    setFilter(next);
  }

  function onGraded(result: GradedAttempt, responses: PartResponse[]) {
    setDrafts((before) => {
      const next = new Map(before);
      next.delete(question.id);
      return next;
    });
    setAnswers((before) => new Map(before).set(question.id, { graded: result, responses }));
    onAttempt?.({
      id: result.attempt_id ?? undefined,
      question_id: question.id,
      topic_id: question.topic_id,
      topic_ids: result.topic_ids,
      score: result.score,
      all_correct: result.all_correct,
      created_at: result.created_at ?? new Date().toISOString(),
    });
  }

  if (retry && retryKeys) {
    return (
      <PracticeRetry
        key={retry.id}
        question={retry}
        keys={retryKeys}
        number={retryIndex + 1}
        count={retries.length}
        onBack={() => setRetryId(null)}
        onNext={() => setRetryId(retries[retryIndex + 1] ?? null)}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[680px] flex-col gap-5 px-5 pt-6 pb-14 sm:px-8 [@media(max-height:400px)]:gap-2 [@media(max-height:400px)]:pt-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            <button
              type="button"
              onClick={onBack}
              disabled={checking}
              className="min-h-8 cursor-pointer text-[12.5px] font-medium text-ink2 hover:text-ink disabled:opacity-50"
            >
              ← {backLabel}
            </button>
            <span className="text-[12px] tabular-nums text-ink2">{answers.size} of {items.length} answered</span>
          </div>

          <div>
            <div role="progressbar" aria-label="Questions answered" aria-valuenow={answers.size}
              aria-valuemin={0} aria-valuemax={items.length} className="mb-4 flex gap-1 [@media(max-height:400px)]:mb-1">
              {items.map((q) => (
                <span
                  key={q.id}
                  className={`h-1 flex-1 rounded-full motion-safe:transition-colors ${
                    answers.has(q.id) ? "bg-accent" : q.id === question?.id ? "bg-accent/40" : "bg-line"
                  }`}
                />
              ))}
            </div>
            <h2 ref={heading} tabIndex={-1} className="text-[18px] outline-none">
              {question
                ? `Question ${index + 1} of ${queue.length}`
                : skipped.length ? "Your practice so far" : "Practice complete"}
            </h2>
            {from === "mock" ? (
              <p className="mt-1 text-[12.5px] text-ink2">These attempts count as practice. Your mock score stays the same.</p>
            ) : null}
          </div>

          {question && budget && !(graded && index + 1 === queue.length) ? (
            <PracticeClock
              minutes={budget}
              checking={checking}
              onStop={() => {
                setBudget(undefined);
                heading.current?.focus({ preventScroll: true });
              }}
              onSummary={() => {
                setViewing(null);
                setIndex(queue.length);
              }}
            />
          ) : null}

          {question ? (
            <div key={question.id} className="flex min-w-0 flex-col gap-5 motion-safe:animate-fade-up [@media(max-height:400px)]:gap-2">
              <QuestionCard
                courseId={courseId}
                question={question}
                graded={graded}
                initialResponses={drafts.get(question.id)}
                onDraftChange={(responses) => setDrafts((before) => new Map(before).set(question.id, responses))}
                onGraded={onGraded}
                onSubmittingChange={setChecking}
                onCite={(n) => setViewing(graded?.sources.find((s) => s.n === n) ?? null)}
                onReported={() => report(question.id)}
                talkThrough={false}
                beforeCheck={
                  <ConfidencePicker value={predictions.get(question.id)} disabled={checking}
                    onChange={(value) => {
                      const next = new Map(predictions);
                      if (value) next.set(question.id, value);
                      else next.delete(question.id);
                      setPredictions(next);
                    }} />
                }
              />
              {graded ? (
                <>
                  {previous !== undefined ? (
                    <p role="status" className="m-0 text-[13px] tabular-nums text-ink2">
                      Last try {reviewScore(previous)} · <strong className="text-ink">This try {reviewScore(graded.score)}</strong>
                    </p>
                  ) : null}
                  <button type="button" onClick={advance} className="button-primary cursor-pointer self-start">
                    {index + 1 === queue.length ? "See summary" : "Next question"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={advance}
                  disabled={checking}
                  className="min-h-8 cursor-pointer self-start text-[12.5px] text-ink2 underline hover:text-ink disabled:opacity-50"
                >
                  Skip for now
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4 motion-safe:animate-fade-up">
              <p className="m-0 text-[14px] text-ink2">
                {answers.size > 0 ? `${right} of ${answers.size} answered correctly` : "No answers checked yet"}
                {skipped.length > 0 ? ` · ${skipped.length} skipped` : ""}
              </p>
              {drafts.size ? (
                <p className="m-0 text-[13px] text-ink2">Unfinished answers stay here until you leave this set or reload.</p>
              ) : null}
              {retries.length ? (
                <div className="flex flex-col items-start gap-2">
                  <button type="button" className="button-primary min-h-10 cursor-pointer" onClick={() => {
                    setViewing(null);
                    setExpanded(null);
                    setFilter("all");
                    setRetryId(retries[0]);
                  }}>
                    Retry from memory ({retries.length})
                  </button>
                  <p className="m-0 text-[12.5px] leading-relaxed text-ink2">
                    Revisit questions you missed or marked Unsure. Your score and review dates stay the same.
                  </p>
                </div>
              ) : null}
              {missed.length ? (
                <button type="button" className="button-secondary cursor-pointer self-start"
                  aria-pressed={filter === "missed"} onClick={() => review("missed")}>
                  {filter === "missed" ? "Show all questions" : `Review missed questions (${missed.length})`}
                </button>
              ) : null}
              <ConfidenceRecap summary={confidence} reviewing={filter === "confidence"} toggle={() => review("confidence")} />
              <ReviewSheet items={missed} sheet={sheet} />
              <ol className="m-0 list-none rounded-[10px] border border-line-soft bg-rail px-4 py-1">
                {items.map((q, i) => {
                  const answer = answers.get(q.id);
                  if (filter === "missed" && (!answer || answer.graded.all_correct)) return null;
                  if (filter === "confidence" && !confidence.revisit.has(q.id)) return null;
                  const open = expanded === q.id;
                  const before = previousScores?.get(q.id);
                  return (
                    <li key={q.id} className="border-b border-line-soft last:border-0">
                      <button
                        type="button"
                        ref={filter === "confidence" && open ? firstReflection : undefined}
                        aria-expanded={answer ? open : undefined}
                        className="flex w-full cursor-pointer items-baseline gap-3 py-3 text-left text-[13px] hover:text-accent-ink"
                        onClick={() => {
                          if (!answer) return revisit(q);
                          setViewing(null);
                          setExpanded(open ? null : q.id);
                        }}
                      >
                        <span className="font-mono text-[11px] text-ink2">{i + 1}</span>
                        <span className="min-w-0 flex-1 wrap-anywhere">
                          {q.hide_topic && !answer ? "Mixed question" : topicTitle(q.topic_id) || "Question"}
                          {answer && before !== undefined ? (
                            <span className="block text-[12px] tabular-nums text-ink2">
                              {reviewScore(before)} → {reviewScore(answer.graded.score)}
                            </span>
                          ) : null}
                        </span>
                        {answer ? (
                          <span className={`shrink-0 font-medium ${answer.graded.all_correct ? "text-accent-ink" : "text-amber"}`}>
                            {answer.graded.all_correct ? "Right" : "Review"} <span aria-hidden>{open ? "▴" : "▾"}</span>
                          </span>
                        ) : (
                          <span className="shrink-0 font-medium text-accent-ink">{drafts.has(q.id) ? "Resume" : "Try now"} →</span>
                        )}
                      </button>
                      {answer && open ? (
                        <div className="pb-5">
                          <ConfidenceReflection key={filter} question={q}
                            prediction={filter === "confidence" ? predictions.get(q.id) : undefined}>
                            <QuestionCard
                              question={q}
                              courseId={courseId}
                              graded={answer.graded}
                              initialResponses={answer.responses}
                              onGraded={() => undefined}
                              onCite={(n) => setViewing(answer.graded.sources.find((s) => s.n === n) ?? null)}
                              onReported={() => report(q.id)}
                            />
                            {answer.graded.all_correct === false ? <ReviewNoteButton sheet={sheet} id={q.id} /> : null}
                          </ConfidenceReflection>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
              <div className="flex flex-wrap gap-2">
                {skipped.length > 0 ? (
                  <button
                    type="button"
                    className="button-primary cursor-pointer"
                    onClick={() => revisit(skipped[0])}
                  >
                    Try skipped questions ({skipped.length})
                  </button>
                ) : null}
                <button type="button" className="button-secondary cursor-pointer" onClick={onBack}>{backLabel}</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {viewing && wide ? (
        <aside className="hidden min-h-0 w-[360px] shrink-0 flex-col border-l border-line bg-rail lg:flex">
          <SourcePanel source={viewing} onBack={closeViewer} backLabel="Close" />
        </aside>
      ) : null}
      {viewing && !wide ? <SourceSheet source={viewing} onClose={closeViewer} /> : null}
    </div>
  );
}
