"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import QuestionCard from "@/components/study/QuestionCard";
import SourcePanel from "@/components/viewer/SourcePanel";
import SourceSheet from "@/components/viewer/SourceSheet";
import type { PracticeItem } from "@/lib/practice-set";
import { reviewScore } from "@/lib/review-queue";
import type { TutorSource } from "@/lib/sse";
import type { AttemptRow, GradedAttempt, PartResponse } from "@/lib/study";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "@/lib/use-media-query";

interface Props {
  courseId: string;
  items: readonly PracticeItem[];
  previousScores?: ReadonlyMap<string, number>;
  topicTitle: (id: string) => string | null;
  from: "coach" | "mock";
  onBack: () => void;
  onAttempt?: (attempt: AttemptRow) => void;
  onReported: (id: string) => void;
}

// The same answer-first card as open-ended practice. This set is finite,
// never generates questions, and can only record ordinary practice attempts.
export default function PracticeSet({ courseId, items, previousScores, topicTitle, from, onBack, onAttempt, onReported }: Props) {
  const [queue, setQueue] = useState(items);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<ReadonlyMap<string, { graded: GradedAttempt; responses: PartResponse[] }>>(new Map());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [viewing, setViewing] = useState<TutorSource | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  const closeViewer = useCallback(() => setViewing(null), []);
  const question = queue[index];
  const graded = answers.get(question?.id)?.graded ?? null;
  const skipped = items.filter((q) => !answers.has(q.id));
  const right = items.filter((q) => answers.get(q.id)?.graded.all_correct).length;
  const backLabel = previousScores ? "Back to review queue" : from === "mock" ? "Back to your report" : "Back to your coach";
  const previous = previousScores?.get(question?.id);

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [question]);

  function advance() {
    setViewing(null);
    setIndex((i) => i + 1);
  }

  function onGraded(result: GradedAttempt, responses: PartResponse[]) {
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

  return (
    <div className="flex min-h-0 flex-1">
      <div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[680px] flex-col gap-5 px-5 pt-6 pb-14 sm:px-8">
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
            <div aria-hidden className="mb-4 flex gap-1">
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

          {question ? (
            <div key={question.id} className="flex min-w-0 flex-col gap-5 motion-safe:animate-fade-up">
              <QuestionCard
                courseId={courseId}
                question={question}
                graded={graded}
                onGraded={onGraded}
                onSubmittingChange={setChecking}
                onCite={(n) => setViewing(graded?.sources.find((s) => s.n === n) ?? null)}
                onReported={() => onReported(question.id)}
                talkThrough={false}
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
              <ol className="m-0 list-none rounded-[10px] border border-line-soft bg-rail px-4 py-1">
                {items.map((q, i) => {
                  const answer = answers.get(q.id);
                  const open = expanded === q.id;
                  const before = previousScores?.get(q.id);
                  return (
                    <li key={q.id} className="border-b border-line-soft last:border-0">
                      <button
                        type="button"
                        disabled={!answer}
                        aria-expanded={answer ? open : undefined}
                        className="flex w-full cursor-pointer items-baseline gap-3 py-3 text-left text-[13px] hover:text-accent-ink disabled:cursor-default disabled:text-ink2"
                        onClick={() => {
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
                        ) : "Skipped"}
                      </button>
                      {answer && open ? (
                        <div className="pb-5">
                          <QuestionCard
                            question={q}
                            courseId={courseId}
                            graded={answer.graded}
                            initialResponses={answer.responses}
                            onGraded={() => undefined}
                            onCite={(n) => setViewing(answer.graded.sources.find((s) => s.n === n) ?? null)}
                            onReported={() => onReported(q.id)}
                          />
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
                    onClick={() => {
                      setViewing(null);
                      setExpanded(null);
                      setQueue(skipped);
                      setIndex(0);
                    }}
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
