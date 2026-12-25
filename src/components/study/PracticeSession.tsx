"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import QuestionCard from "@/components/study/QuestionCard";
import CitationViewer from "@/components/viewer/CitationViewer";
import WritingWait from "@/components/study/WritingWait";
import { FunctionError } from "@/lib/functions";
import { missesReturn } from "@/lib/practice-end";
import { userMessage } from "@/lib/user-message";
import { writeAhead, type WriteStage } from "@/lib/shared-write";
import { writeQuestions } from "@/lib/write-questions";
import type { TutorSource } from "@/lib/sse";
import type { AttemptRow, GradedAttempt, QuestionRow, TopicRow } from "@/lib/study";
import { pickNext } from "../../../supabase/functions/_shared/study-progress.ts";

interface Props {
  courseId: string;
  examId: string;
  topics: TopicRow[];
  questions: QuestionRow[];
  attempts: AttemptRow[];
  /** Practice one topic; null mixes the exam's topics, weakest first. */
  topicId: string | null;
  /** The course's files the student can open in its study mode. */
  readings: readonly { id: string; title: string }[];
  /** A missed question comes round again before the exam. */
  returns: boolean;
  /** What to do after this, shown once practice is finished. */
  next: ReactNode;
  onBack: () => void;
  onQuestionsAdded: (questions: QuestionRow[]) => void;
  onAttempt: (attempt: AttemptRow) => void;
  onReported: (questionId: string) => void;
  /** Questions held by a mock exam that isn't handed in yet; never served here. */
  reservedIds?: ReadonlySet<string>;
}

type Notice = { tone: "info" | "warn"; text: string; retry?: boolean } | null;

// One question at a time: answer, see the worked solution, move on. New
// questions are written only when nothing unanswered (or due for another try)
// is left in the weakest topics, and from the second set on, while the student
// works on the last one ready.
export default function PracticeSession({
  courseId,
  examId,
  topics,
  questions,
  attempts,
  topicId,
  readings,
  returns,
  next: nextStep,
  onBack,
  onQuestionsAdded,
  onAttempt,
  onReported,
  reservedIds,
}: Props) {
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [graded, setGraded] = useState<GradedAttempt | null>(null);
  const [checking, setChecking] = useState(false);
  const [stage, setStage] = useState<WriteStage>("reading");
  /** The topic whose question the student is waiting for. */
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [viewing, setViewing] = useState<TutorSource | null>(null);
  const [answered, setAnswered] = useState(0);
  const [missed, setMissed] = useState<readonly string[]>([]);
  const [finished, setFinished] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const skip = useRef(new Set<string>(reservedIds));
  const waiting = useRef(false);
  /** The topic being written for. */
  const writing = useRef<string | null>(null);
  const left = useRef(false);
  /** How many were answered when the last set was written ahead. */
  const aheadAt = useRef(0);
  const topicTitle = topicId ? topics.find((t) => t.id === topicId)?.title : null;

  const show = useCallback((questionId: string | null, writeTopicId: string | null = null) => {
    waiting.current = writeTopicId !== null;
    setWaitingFor(writeTopicId);
    setCurrentId(questionId);
  }, []);

  const writeFor = useCallback(
    async (writeTopicId: string, ahead = false) => {
      writing.current = writeTopicId;
      const known = new Set([...questions.map((q) => q.id), ...skip.current]);
      let notice: Notice;
      let got: number;
      do {
        got = 0;
        notice = {
          tone: "warn",
          text: "Polya couldn't write a question it was sure of for this topic. Try again, or practice another topic.",
          retry: true,
        };
        try {
          await writeQuestions(examId, writeTopicId, {
            onStage: setStage,
            onQuestion: (question) => {
              got++;
              known.add(question.id);
              onQuestionsAdded([question]);
              if (waiting.current) show(question.id);
            },
            wanted: () => !left.current,
          }, { known, ahead: ahead && !waiting.current });
        } catch (err) {
          got = 0;
          const calm = err instanceof FunctionError && (err.code === "busy" || err.code === "rate_limited");
          notice = calm ? { tone: "info", text: err.message } : { tone: "warn", text: userMessage(err), retry: true };
        }
        // A set that came up short after the student answered what there was: they're waiting for the next one.
      } while (got > 0 && waiting.current && !left.current);
      writing.current = null;
      if (!waiting.current) return;
      show(null);
      setNotice(notice);
    },
    [examId, onQuestionsAdded, questions, show],
  );

  const next = useCallback(() => {
    if (currentId) skip.current.add(currentId);
    setGraded(null);
    setViewing(null);
    setNotice(null);
    const step = pickNext({ topics, questions, attempts, now: Date.now(), topicId, skip: skip.current });
    if (step.kind === "question") {
      show(step.questionId);
    } else if (step.kind === "write") {
      show(null, writing.current ?? step.topicId);
      if (!writing.current) void writeFor(step.topicId);
    } else {
      show(null);
      setNotice({ tone: "info", text: "Add a topic to this exam to start practicing." });
    }
  }, [attempts, currentId, questions, show, topicId, topics, writeFor]);

  useEffect(() => {
    if (finished || writing.current) return;
    const ahead = writeAhead({
      topics, questions, attempts, now: Date.now(), topicId, skip: skip.current,
      currentId: graded ? null : currentId, answered: answered - aheadAt.current,
    });
    if (!ahead) return;
    aheadAt.current = answered;
    void writeFor(ahead, true);
  }, [answered, attempts, currentId, finished, graded, questions, topicId, topics, writeFor]);

  useEffect(() => {
    left.current = false;
    return () => { left.current = true; };
  }, []);

  useEffect(() => {
    // A reading opened during the wait stays open, and keeps the focus.
    if (document.activeElement?.closest("[data-reading]")) return;
    scroller.current?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [currentId, finished]);

  // Pick the first question once, on open.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    next();
  }, [next]);

  const waitingTopic = waitingFor ? topics.find((t) => t.id === waitingFor) : undefined;
  const question = currentId ? questions.find((q) => q.id === currentId) ?? null : null;

  function handleGraded(result: GradedAttempt) {
    setGraded(result);
    setAnswered((n) => n + 1);
    if (question) {
      if (!result.all_correct) setMissed((ids) => [...ids, question.id]);
      onAttempt({
        id: result.attempt_id ?? undefined,
        question_id: question.id,
        topic_id: question.topic_id,
        topic_ids: result.topic_ids,
        score: result.score,
        all_correct: result.all_correct,
        created_at: result.created_at ?? new Date().toISOString(),
      });
    }
  }

  const openCitation = useCallback(
    (n: number) => setViewing(graded?.sources.find((source) => source.n === n) ?? null),
    [graded],
  );
  const closeViewer = useCallback(() => setViewing(null), []);

  if (finished) {
    const right = answered - missed.length;
    const back = returns ? missesReturn(missed.filter((id) => questions.some((q) => q.id === id && q.status === "active")).length) : null;
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[680px] flex-col gap-5 px-5 pt-9 pb-14 motion-safe:animate-fade-up sm:px-8">
          <div className="flex flex-col gap-1.5">
            <h2 ref={heading} tabIndex={-1} className="text-[18px] outline-none">Practice done</h2>
            <p className="m-0 text-[14px] text-ink2">{right} of {answered} right on the first try{topicTitle ? ` · ${topicTitle}` : ""}</p>
            {back ? <p className="m-0 text-[13px] text-ink2">{back}</p> : null}
          </div>
          {nextStep}
          <button type="button" onClick={onBack} className={`${nextStep ? "button-secondary" : "button-primary"} cursor-pointer self-start`}>
            Back to your exam
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[680px] flex-col gap-6 px-5 pt-7 pb-14 sm:px-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {answered === 0 ? (
              <>
                <button type="button" onClick={onBack} className="cursor-pointer text-[12.5px] text-ink3 hover:text-ink">
                  ← Back to your exam
                </button>
                <span className="text-[12.5px] text-ink3">·</span>
              </>
            ) : null}
            <h2 ref={heading} tabIndex={-1} className="text-[12.5px] tracking-normal outline-none">{topicTitle ?? "Mixed practice"}</h2>
            {answered > 0 ? (
              <>
                <span className="text-[12px] tabular-nums text-ink2">{answered} answered</span>
                <button type="button" disabled={checking} className="button-secondary ml-auto h-8 cursor-pointer text-[12.5px] disabled:opacity-50"
                  onClick={() => {
                    left.current = true;
                    setFinished(true);
                  }}>
                  Finish
                </button>
              </>
            ) : null}
          </div>

          {question ? (
            <QuestionCard
              key={question.id}
              courseId={courseId}
              question={question}
              graded={graded}
              onGraded={handleGraded}
              onSubmittingChange={setChecking}
              onCite={openCitation}
              onReported={() => onReported(question.id)}
              next={(settled) => <>
                {settled && returns && question.status === "active" && graded?.all_correct === false ? (
                  <p className="m-0 text-[13px] text-ink2">You can try this one again in a day.</p>
                ) : null}
                <button type="button" onClick={next}
                  className={`${settled ? "button-primary" : "button-secondary"} h-9 cursor-pointer`}>
                  Next question
                </button>
              </>}
            />
          ) : null}

          {waitingTopic ? (
            <WritingWait topic={waitingTopic} stage={stage} readings={readings} onOpen={setViewing} />
          ) : null}

          {notice ? (
            <div
              role="status"
              className={`flex flex-wrap items-center gap-3 rounded-lg px-3.5 py-3 text-[12.5px] ${
                notice.tone === "warn" ? "bg-amber-soft text-amber" : "bg-rail text-ink2"
              }`}
            >
              <span className="min-w-0 flex-1">{notice.text}</span>
              {notice.retry ? (
                <button type="button" onClick={next} className="button-secondary h-8 cursor-pointer text-[12.5px]">
                  Try again
                </button>
              ) : null}
            </div>
          ) : null}

          {!graded && question ? (
            <button type="button" onClick={next} disabled={checking} className="cursor-pointer self-start text-[12.5px] text-ink3 underline hover:text-ink disabled:opacity-50">
              Skip for now
            </button>
          ) : null}
        </div>
      </div>

      <div data-reading className="contents">
        <CitationViewer source={viewing} onClose={closeViewer} />
      </div>
    </div>
  );
}
