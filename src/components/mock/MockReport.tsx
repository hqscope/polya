"use client";

import { ArrowDown, Flag, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import PracticeSet from "@/components/study/PracticeSet";
import QuestionCard from "@/components/study/QuestionCard";
import ReviewSheet, { ReviewNoteButton, useReviewSheet } from "@/components/study/ReviewSheet";
import CitationViewer from "@/components/viewer/CitationViewer";
import { missedQuestion } from "@/lib/missed-questions";
import { formatPoints, topicAdvice, type MockReview, type ReviewQuestion } from "@/lib/mock-exam";
import { hasResult, mockReviewSelection, type ReviewFilter } from "@/lib/mock-review";
import type { PracticeItem } from "@/lib/practice-set";
import type { TutorSource } from "@/lib/sse";
import type { GradedAttempt } from "@/lib/study";

interface Props {
  courseId: string;
  examId: string;
  mockId: string;
  title: string;
  minutes: number;
  review: MockReview;
  topics: { id: string; title: string }[];
  initialFlags?: readonly string[];
  /** Another device handed in first, with different answers from the ones just sent. */
  otherAnswers?: boolean;
  /** Opened in place of the mock just handed in, so reading starts here. */
  arriving?: boolean;
}

function gradedFor(question: ReviewQuestion): GradedAttempt | null {
  if (!question.attempt || !question.key || !hasResult(question)) return null;
  return {
    attempt_id: question.attempt.id,
    results: question.attempt.results,
    score: question.attempt.score,
    all_correct: question.attempt.all_correct,
    answers: question.key.answers,
    explanation: question.key.explanation,
    sources: question.sources ?? [],
  };
}

function canReflect(question: ReviewQuestion) {
  return question.attempt?.all_correct === false && hasResult(question);
}

function outcome(question: ReviewQuestion): { label: string; good: boolean } {
  const attempt = question.attempt;
  if (!attempt || attempt.question_id !== question.id) return { label: "Not graded", good: false };
  if (attempt.all_correct) return { label: "Right", good: true };
  return attempt.score > 0 ? { label: "Partly right", good: false } : { label: "Not quite", good: false };
}

// A handed-in mock: the score, how each topic went and what to do next, and
// every question with its worked solution. "Review with Polya" hands the
// report to the exam coach.
export default function MockReport({ courseId, examId, mockId, title, minutes, review, topics, initialFlags = [], otherAnswers = false, arriving = false }: Props) {
  const { report } = review;
  const [viewing, setViewing] = useState<TutorSource | null>(null);
  const [topic, setTopic] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [flags, setFlags] = useState<ReadonlySet<string>>(() => new Set(initialFlags));
  const [retries, setRetries] = useState<ReadonlyMap<string, boolean>>(new Map());
  const reportHeading = useRef<HTMLHeadingElement>(null);
  const questionsHeading = useRef<HTMLHeadingElement>(null);
  const returning = useRef(false);
  const [reported, setReported] = useState<ReadonlySet<string>>(new Set());
  const [retry, setRetry] = useState<PracticeItem[] | null>(null);
  const sheet = useReviewSheet();
  const topicTitle = new Map(report.per_topic.map((row) => [row.topic_id, row.title]));
  for (const item of topics) topicTitle.set(item.id, item.title);
  const examHref = `/app/courses/${courseId}/study/${examId}`;
  const closeViewer = useCallback(() => setViewing(null), []);
  const overtimeMinutes = Math.ceil(report.overtime_seconds / 60);
  const selection = mockReviewSelection({ questions: review.questions, topic, filter, flags, reported, retries });
  const { shown, eligible, remaining, counts, tried, corrected } = selection;
  const markReported = (id: string) => setReported((current) => new Set(current).add(id));

  function focusQuestions() {
    questionsHeading.current?.focus({ preventScroll: true });
    questionsHeading.current?.scrollIntoView({ block: "start" });
  }

  useEffect(() => {
    if (arriving) reportHeading.current?.focus({ preventScroll: true });
  }, [arriving]);

  useEffect(() => {
    if (!retry && returning.current) {
      returning.current = false;
      focusQuestions();
    }
  }, [retry]);

  function reviewTopic(id: string | null) {
    closeViewer();
    setTopic(id);
    setFilter("all");
    requestAnimationFrame(focusQuestions);
  }

  function toggleFlag(id: string) {
    const next = new Set(flags);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setFlags(next);
    if (filter === "flagged") {
      closeViewer();
      requestAnimationFrame(focusQuestions);
    }
  }

  function practice(items: PracticeItem[]) {
    closeViewer();
    returning.current = true;
    setRetry(items);
  }

  if (retry) {
    return (
      <PracticeSet
        courseId={courseId}
        items={retry}
        topicTitle={(id) => topicTitle.get(id) ?? null}
        from="mock"
        onBack={() => setRetry(null)}
        onAttempt={(attempt) => setRetries((previous) => new Map(previous).set(attempt.question_id, attempt.all_correct))}
        onReported={markReported}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[720px] flex-col gap-7 px-5 pt-9 pb-14 sm:px-8">
          <header className="flex flex-col gap-2 border-b border-line pb-5">
            <p className="eyebrow m-0">Mock exam report</p>
            <h2 ref={reportHeading} tabIndex={-1} className="text-[21px] outline-none">{title}</h2>
            <p className="m-0 text-[28px] font-semibold tabular-nums tracking-[-0.02em]">
              {Math.round(report.score * 100)}%{" "}
              <span className="text-[15px] font-normal text-ink2">
                · {formatPoints(report.earned)} of {report.possible}
              </span>
            </p>
            <p className="m-0 text-[12.5px] text-ink3">
              Used {report.minutes_used} of {minutes} minutes
              {overtimeMinutes > 0 ? ` · handed in ${overtimeMinutes} minute${overtimeMinutes === 1 ? "" : "s"} late` : ""}
            </p>
            {otherAnswers ? (
              <p role="status" className="m-0 rounded-lg bg-rail px-3.5 py-3 text-[12.5px] text-ink2">
                This mock was already handed in with different answers. The first ones handed in count, so this report is about those.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Link href={`${examHref}?review=${mockId}`} className="button-primary h-9 grow px-3 text-[13px] sm:grow-0">
                Review with Polya
              </Link>
              {eligible.length > 0 ? (
                <button
                  type="button"
                  className="button-secondary h-9 grow cursor-pointer px-3 text-[13px] sm:grow-0"
                  onClick={() => practice(eligible)}
                >
                  Retry missed questions ({eligible.length})
                </button>
              ) : null}
              <Link href={examHref} className="tap inline-flex min-h-8 items-center text-[13px] font-medium hover:underline sm:px-2">
                Back to the exam
              </Link>
            </div>
          </header>

          {report.per_topic.length > 0 ? (
            <section className="flex flex-col gap-2.5">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">By topic, weakest first</h3>
              <div role="region" aria-label="Score by topic" tabIndex={0} className="overflow-x-auto rounded-[9px] border border-line-soft">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead className="bg-rail text-[11.5px] text-ink3">
                    <tr>
                      <th scope="col" className="px-3.5 py-2 font-semibold">
                        Topic
                      </th>
                      <th scope="col" className="px-3.5 py-2 font-semibold max-sm:text-right">
                        Score
                      </th>
                      <th scope="col" className="hidden px-3.5 py-2 font-semibold sm:table-cell">
                        What next
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.per_topic.map((row) => {
                      const fraction = row.possible > 0 ? row.earned / row.possible : 0;
                      return (
                        <tr key={row.topic_id} className="border-t border-line-soft max-sm:align-top">
                          <th scope="row" className="px-3.5 py-2.5 font-medium [overflow-wrap:anywhere] max-sm:w-full max-sm:pr-0">
                            {selection.topics.has(row.topic_id) ? (
                              <button type="button" onClick={() => reviewTopic(row.topic_id)}
                                aria-label={`Review questions on ${row.title}`}
                                className="inline-flex min-h-10 cursor-pointer items-center gap-1 text-left text-accent-ink hover:underline">
                                {row.title}<ArrowDown aria-hidden size={13} className="shrink-0" />
                              </button>
                            ) : row.title}
                            <span className="block text-[12.5px] font-normal leading-relaxed text-ink2 sm:hidden">
                              {topicAdvice(fraction)}
                            </span>
                          </th>
                          <td className="px-3.5 py-2.5 whitespace-nowrap tabular-nums text-ink2 max-sm:pt-5">
                            {formatPoints(row.earned)}/{row.possible} · {Math.round(fraction * 100)}%
                          </td>
                          <td className="hidden px-3.5 py-2.5 text-ink2 sm:table-cell">{topicAdvice(fraction)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <ReviewSheet
            items={review.questions.flatMap((q, i) => canReflect(q)
              ? [{ ...missedQuestion(q, i + 1), topic: topicTitle.get(q.topic_id) ?? null }] : [])}
            sheet={sheet}
          />

          <section aria-label="Review questions" className="flex min-w-0 flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 ref={questionsHeading} tabIndex={-1}
                className="min-w-0 scroll-mt-4 text-[16px] font-semibold [overflow-wrap:anywhere]">
                {topic ? topicTitle.get(topic) : "Review questions"}
              </h3>
              {topic ? (
                <button type="button" onClick={() => reviewTopic(null)}
                  className="inline-flex min-h-10 cursor-pointer items-center gap-1 text-[13px] font-medium text-accent-ink hover:underline">
                  <X size={14} aria-hidden /> All topics
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1 rounded-[10px] bg-rail p-1" role="group" aria-label="Question filter">
              {(["all", "missed", "flagged"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={filter === value}
                  onClick={() => { closeViewer(); setFilter(value); }}
                  className={`min-h-10 grow cursor-pointer rounded-[7px] px-2 text-[12.5px] font-medium tabular-nums ${
                    filter === value ? "bg-surface text-accent-ink shadow-card" : "text-ink2 hover:text-ink"
                  }`}>
                  {{ all: "All", missed: "Missed", flagged: "Flagged" }[value]} ({counts[value]})
                </button>
              ))}
            </div>
            <div role="status" className="text-[12.5px] leading-relaxed text-ink2">
              {shown.length === 0 ? (
                filter === "flagged" ? "No flags here. Use the flag beside a question to keep it for another look." :
                filter === "missed" ? "No missed questions here." : "No questions to show."
              ) : (
                <>
                  <span className="sr-only">Showing {shown.length} of {counts.all} questions. </span>
                  {tried ? `${corrected} of ${corrected + remaining.length} corrected in practice. Your mock score stays the same.` :
                    counts.flagged > 0 ? "Flags stay here until you leave or reload this report." : null}
                </>
              )}
            </div>
            {remaining.length > 0 && (topic || filter === "flagged" || tried > 0) ? (
              <button type="button" onClick={() => practice(remaining)} className="button-secondary min-h-10 cursor-pointer self-start px-3 text-[13px]">
                {tried ? "Retry remaining misses" : filter === "flagged" ? "Retry flagged misses" : "Retry misses in this topic"} ({remaining.length})
              </button>
            ) : null}
            <ol className="m-0 flex list-none flex-col gap-2 p-0">
              {shown.map(({ question, number, ids, flagged }) => {
                const graded = gradedFor(question);
                const mark = outcome(question);
                const topicNames = ids.map((id) => topicTitle.get(id)).filter(Boolean).join(" + ");
                const latest = retries.get(question.id);
                return (
                  <li key={question.id} className="relative">
                    <button type="button" aria-pressed={flagged} aria-label={`Flag question ${number}`}
                      onClick={() => toggleFlag(question.id)}
                      className={`absolute top-0 right-0 flex size-11 cursor-pointer items-center justify-center rounded-lg hover:bg-rail ${
                        flagged ? "text-accent-ink" : "text-ink3"
                      }`}>
                      <Flag size={15} fill={flagged ? "currentColor" : "none"} aria-hidden />
                    </button>
                    <details className="rounded-[10px] border border-line bg-surface shadow-card">
                      <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-2 pr-11 pl-3 sm:gap-3 sm:pl-4">
                        <span className="font-mono text-[12px] text-ink3"><span className="sr-only">Question </span>{number}</span>
                        <span className="min-w-0 flex-1 text-[13px] text-ink2">
                          <span className="line-clamp-2 [overflow-wrap:anywhere]">{topicNames || "Question"}</span>
                          {latest !== undefined ? (
                            <span className={`block text-[11.5px] ${latest ? "text-accent-ink" : "text-ink3"}`}>
                              {latest ? "Right on retry" : "Try again"}
                            </span>
                          ) : null}
                        </span>
                        <span
                          className={`shrink-0 rounded px-2 py-[3px] text-[10px] font-[650] uppercase tracking-[0.07em] ${
                            mark.good ? "bg-accent-soft text-accent-ink" : "bg-amber-soft text-amber"
                          }`}
                        >
                          <span className="sr-only">On the mock, </span>{mark.label}
                        </span>
                      </summary>
                      <div className="border-t border-line-soft px-4 pt-4 pb-5">
                        {topicNames ? <p className="mt-0 mb-3 text-[12.5px] text-ink2 [overflow-wrap:anywhere]">{topicNames}</p> : null}
                        {graded ? (
                          <QuestionCard
                            courseId={courseId}
                            question={question}
                            graded={graded}
                            initialResponses={question.attempt?.responses ?? null}
                            onGraded={() => undefined}
                            onCite={(n) => setViewing(question.sources?.find((s) => s.n === n) ?? null)}
                            onReported={() => markReported(question.id)}
                            talkThrough={false}
                          />
                        ) : (
                          <p className="m-0 text-[12.5px] text-ink3">This question&apos;s result couldn&apos;t be loaded.</p>
                        )}
                        {canReflect(question) ? <ReviewNoteButton sheet={sheet} id={question.id} /> : null}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      </div>

      <CitationViewer source={viewing} onClose={closeViewer} />
    </div>
  );
}
