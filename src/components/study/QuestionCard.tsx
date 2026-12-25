"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import MathText from "@/components/MathText";
import MessageBubble from "@/components/chat/MessageBubble";
import PartField from "@/components/study/PartField";
import { AI_BUSY_POLYA_STUDY } from "@/lib/ai-busy";
import { sourceLocation } from "@/lib/citations";
import { FunctionError, invokeFunction } from "@/lib/functions";
import { checkAgain, secondTryParts } from "@/lib/second-try";
import { userMessage } from "@/lib/user-message";
import {
  draftsFromResponses,
  partsReady,
  responsesFromDrafts,
  scoreLabel,
  type Draft,
  type GradedAttempt,
  type PartResponse,
  type QuestionRow,
} from "@/lib/study";

interface Props {
  courseId: string;
  question: Pick<QuestionRow, "id" | "stem" | "parts">;
  /** Set once graded; the card then shows results instead of inputs. */
  graded: GradedAttempt | null;
  onGraded: (graded: GradedAttempt, responses: PartResponse[]) => void;
  /** Keep navigation from advancing while this answer is being checked. */
  onSubmittingChange?: (pending: boolean) => void;
  onCite: (n: number) => void;
  onReported: () => void;
  /** What was submitted, for a card shown again after a reload. */
  initialResponses?: PartResponse[] | null;
  /** The open set can restore a skipped answer, including unfinished parts. */
  onDraftChange?: (responses: PartResponse[]) => void;
  /** Show the "Talk it through with Polya" link (off inside the exam coach, which already talks it through). */
  talkThrough?: boolean;
  /** Fold the worked solution away until it's opened. */
  explanationCollapsed?: boolean;
  /** Optional practice reflection, kept separate from the graded responses. */
  beforeCheck?: ReactNode;
  /** After a miss, offer another go before the solution (off inside the exam coach, which explains the miss itself). */
  secondTry?: boolean;
  /** What comes after the results. `settled` once the solution is showing. */
  next?: (settled: boolean) => ReactNode;
}

export default function QuestionCard({
  courseId,
  question,
  graded,
  onGraded,
  onSubmittingChange,
  onCite,
  onReported,
  initialResponses,
  onDraftChange,
  talkThrough = true,
  explanationCollapsed = false,
  beforeCheck,
  secondTry = true,
  next,
}: Props) {
  const name = useId();
  const [drafts, setDrafts] = useState<Draft[]>(() => draftsFromResponses(question.parts, initialResponses));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reportNote, setReportNote] = useState("");
  const [sendingReport, setSendingReport] = useState(false);
  const [reported, setReported] = useState(false);
  // Parts still open for another try. The solution waits until there are none.
  const [open, setOpen] = useState<readonly number[]>([]);
  const [missedAgain, setMissedAgain] = useState(false);
  const [fixed, setFixed] = useState<readonly number[]>([]);
  const outcome = useRef<HTMLParagraphElement>(null);
  const justChecked = useRef(false);
  const checkedFrom = useRef<Element | null>(null);

  // The button that checked the answer is gone, so carry on from the outcome.
  useEffect(() => {
    if (!graded || !justChecked.current) return;
    justChecked.current = false;
    outcome.current?.focus({ preventScroll: true });
    outcome.current?.scrollIntoView({ block: "nearest" });
  }, [graded, open]);

  // Everything is off while an answer is checked, so a check that fails puts the student back where they were.
  useEffect(() => {
    if (submitting || !(checkedFrom.current instanceof HTMLElement)) return;
    if (document.activeElement === document.body) checkedFrom.current.focus({ preventScroll: true });
    checkedFrom.current = null;
  }, [submitting]);

  function update(i: number, patch: Partial<Draft>) {
    const next = drafts.map((draft, j) => (j === i ? { ...draft, ...patch } : draft));
    setDrafts(next);
    setMissedAgain(false);
    if (graded) return;
    onDraftChange?.(responsesFromDrafts(question.parts, next));
  }

  const ready = partsReady(question.parts, drafts);
  const hasWritten = question.parts.some((part) => part.kind === "free_response");

  async function submit() {
    checkedFrom.current = document.activeElement;
    setSubmitting(true);
    onSubmittingChange?.(true);
    setError(null);
    const responses = responsesFromDrafts(question.parts, drafts);
    try {
      const result = await invokeFunction<GradedAttempt>("polya-study", {
        action: "submit_attempt",
        question_id: question.id,
        responses,
      });
      justChecked.current = true;
      if (secondTry) setOpen(secondTryParts(question.parts, result));
      onGraded(result, responses);
    } catch (err) {
      // An unreadable answer ("bad_answer") records nothing; its message says why.
      setError(
        err instanceof FunctionError && err.code === "bad_answer"
          ? err.message
          : err instanceof FunctionError && err.code === "busy"
          ? AI_BUSY_POLYA_STUDY
          : userMessage(err),
      );
    } finally {
      setSubmitting(false);
      onSubmittingChange?.(false);
    }
  }

  function tryAgain() {
    if (!graded) return;
    const check = checkAgain(question.parts, graded.answers, drafts, open, question.stem);
    setError(check.ok ? null : check.message);
    if (!check.ok) return;
    const stuck = check.open.length === open.length;
    setMissedAgain(stuck);
    if (stuck) return;
    justChecked.current = true;
    setFixed([...fixed, ...open.filter((i) => !check.open.includes(i))]);
    setOpen(check.open);
  }

  function showSolution() {
    justChecked.current = true;
    setError(null);
    setMissedAgain(false);
    setOpen([]);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!graded) void submit();
    else tryAgain();
  }

  async function report() {
    setSendingReport(true);
    setError(null);
    try {
      await invokeFunction("polya-study", { action: "flag_question", question_id: question.id, note: reportNote });
      setReported(true);
      setReporting(false);
      onReported();
    } catch (err) {
      setError(userMessage(err));
    } finally {
      setSendingReport(false);
    }
  }

  const settled = Boolean(graded) && open.length === 0;
  const reading = graded?.sources.find((source) => !source.closed);
  const solved = (i: number) => {
    const result = graded?.results[i];
    return fixed.includes(i) || Boolean(result?.ok && result.correct);
  };

  const explanation = graded ? (
    <MessageBubble
      message={{ role: "assistant", content: graded.explanation, sources: graded.sources }}
      messageIndex={0}
      onCiteClick={(_, n) => onCite(n)}
    />
  ) : null;

  return (
    <article>
      <form onSubmit={onSubmit} className="flex flex-col gap-5">
        <div className="text-[14.5px] leading-[1.75] whitespace-pre-line text-ink">
          <MathText text={question.stem} />
        </div>

        {question.parts.map((part, i) => (
          <PartField
            key={i}
            part={part}
            stem={question.stem}
            index={i}
            count={question.parts.length}
            name={`${name}-p${i}`}
            draft={drafts[i]!}
            onChange={(patch) => update(i, patch)}
            disabled={submitting}
            result={fixed.includes(i) ? { ok: true, correct: true } : graded?.results[i] ?? null}
            partKey={settled || solved(i) ? graded?.answers[i] ?? null : null}
            again={open.includes(i)}
          />
        ))}

        {error ? (
          <p role="alert" className="m-0 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">
            {error}
          </p>
        ) : null}

        {!graded && beforeCheck}
        {!graded ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="submit"
              disabled={!ready || submitting}
              className="button-primary min-h-9 cursor-pointer disabled:cursor-default disabled:opacity-50"
            >
              {submitting ? (hasWritten ? "Reading your work…" : "Checking…") : "Check my answer"}
            </button>
            {!ready ? <span className="text-[12px] text-ink3">Answer every part first.</span> : null}
          </div>
        ) : (
          <section className="flex flex-col gap-3 border-t border-line pt-5">
            <p ref={outcome} tabIndex={-1} role="status" className="m-0 scroll-mb-28 text-[13px] leading-relaxed text-ink2 outline-none">
              <strong className="font-semibold text-ink">{scoreLabel(question.parts, graded.results)}{fixed.length > 0 ? " on your first try" : ""}.</strong>
              {open.length > 0
                ? missedAgain
                  ? " Still not quite. Check how you set it up, or see the solution."
                  : ` Change ${open.length === 1 ? "the answer" : "the answers"} marked “Not quite” and check again. Your first try is the one that counts.`
                : fixed.length > 0 && question.parts.every((_, i) => solved(i))
                ? " You worked out the rest yourself."
                : ""}
            </p>
            {!settled ? (
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={!ready} className="button-primary min-h-9 cursor-pointer disabled:cursor-default disabled:opacity-50">
                  Check again
                </button>
                <button type="button" onClick={showSolution} className="button-secondary min-h-9 cursor-pointer">
                  Show the solution
                </button>
                {reading ? (
                  <button type="button" onClick={() => onCite(reading.n)}
                    className="min-h-9 cursor-pointer text-left text-[12.5px] font-medium text-accent-ink hover:underline">
                    Look back at {reading.title}, {sourceLocation(reading)}
                  </button>
                ) : null}
              </div>
            ) : explanationCollapsed ? (
              <details className="flex flex-col gap-3">
                <summary className="cursor-pointer text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">
                  Worked solution
                </summary>
                <div className="pt-3">{explanation}</div>
              </details>
            ) : (
              <>
                <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">Worked solution</span>
                {explanation}
              </>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
              {talkThrough && settled ? (
                <Link
                  href={`/app/courses/${courseId}?practice=${question.id}`}
                  prefetch={false}
                  className="text-[12.5px] font-semibold text-accent-ink hover:underline"
                >
                  Talk it through with Polya →
                </Link>
              ) : null}
              {reported ? (
                <span className="text-[12px] text-ink3">Thanks. This question won&apos;t come up again.</span>
              ) : (
                <button
                  type="button"
                  onClick={() => setReporting((open) => !open)}
                  className="cursor-pointer text-[12px] text-ink3 underline hover:text-ink"
                >
                  Report a problem with this question
                </button>
              )}
            </div>
            {reporting ? (
              <div className="flex flex-col gap-2">
                <textarea
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder="What's wrong? (optional) For example, the answer looks off, or it's not on the exam"
                  className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-[9px] text-[12.5px] outline-none placeholder:text-ink3 focus:border-accent"
                />
                <button type="button" onClick={() => void report()} disabled={sendingReport} className="button-secondary h-8 cursor-pointer self-start text-[12.5px] disabled:opacity-60">
                  {sendingReport ? "Sending…" : "Send report"}
                </button>
              </div>
            ) : null}
          </section>
        )}
      </form>
      {graded && next ? <div className="mt-5 flex flex-col items-start gap-5">{next(settled)}</div> : null}
    </article>
  );
}
