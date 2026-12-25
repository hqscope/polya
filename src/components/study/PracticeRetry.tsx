import { useEffect, useId, useRef, useState } from "react";

import MathText from "@/components/MathText";
import PartField from "@/components/study/PartField";
import { checkRetry, type RetryCheck } from "@/lib/practice-retry";
import type { PracticeItem } from "@/lib/practice-set";
import { emptyDraft, partsReady, type Draft, type GradedAttempt } from "@/lib/study";

interface Props {
  question: PracticeItem;
  keys: GradedAttempt["answers"];
  number: number;
  count: number;
  onNext: () => void;
  onBack: () => void;
}

// Remount on each question. This card has no previous responses, submission
// callback or storage. Only an explicit, complete check can reveal a key.
export default function PracticeRetry({ question, keys, number, count, onNext, onBack }: Props) {
  const name = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [drafts, setDrafts] = useState(() => question.parts.map(emptyDraft));
  const [check, setCheck] = useState<RetryCheck | null>(null);
  const ready = partsReady(question.parts, drafts);
  const written = question.parts.some((part) => part.kind === "free_response");

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => { if (check?.ok) feedback.current?.focus(); }, [check]);

  function edit(index: number, patch: Partial<Draft>) {
    setCheck(null);
    setDrafts((before) => before.map((draft, i) => i === index ? { ...draft, ...patch } : draft));
  }

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[680px] flex-col gap-5 px-5 pt-6 pb-14 motion-safe:animate-fade-up sm:px-8">
        <button type="button" className="min-h-8 cursor-pointer self-start text-[12.5px] font-medium text-ink2 hover:text-ink" onClick={onBack}>
          ← Back to original results
        </button>
        <div>
          <h2 ref={heading} tabIndex={-1} className="text-[18px] outline-none">Retry {number} of {count}</h2>
          <p className="mt-1 mb-0 text-[13px] leading-relaxed text-ink2">
            This self-check stays on this screen. Your score and review dates stay the same.
            {written ? " You’ll check your written work yourself." : ""}
          </p>
        </div>
        {check?.ok ? (
          <p ref={feedback} tabIndex={-1} className="m-0 rounded-lg bg-rail px-4 py-3 text-[13px] font-medium outline-none">
            {check.checked ? `You got ${check.right} of ${check.checked} right. ` : ""}
            {written ? "Compare your reasoning with the sample answer for each written part." : ""}
          </p>
        ) : null}
        <div className="text-[14.5px] leading-[1.75] whitespace-pre-line wrap-anywhere text-ink">
          <MathText text={question.stem} />
        </div>
        {question.parts.map((part, i) => (
          <PartField
            key={i}
            name={`${name}-p${i}`}
            part={part}
            stem={question.stem}
            count={question.parts.length}
            index={i}
            draft={drafts[i]}
            onChange={(patch) => edit(i, patch)}
            selfCheck
            disabled={Boolean(check?.ok)}
            result={check?.ok ? check.results[i] : null}
            partKey={check?.ok ? keys[i] : null}
          />
        ))}
        {check && !check.ok ? <p role="alert" className="m-0 text-[13px] text-danger">{check.message}</p> : null}
        {check?.ok ? (
          <button type="button" className="button-primary min-h-10 cursor-pointer self-start" onClick={onNext}>
            {number === count ? "Finish self-check" : "Next retry"}
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="button-primary min-h-10 cursor-pointer disabled:opacity-50"
              disabled={!ready} onClick={() => setCheck(checkRetry(question.parts, keys, drafts, question.stem))}>
              Check my retry
            </button>
            {number < count ? (
              <button type="button" className="min-h-10 cursor-pointer text-[13px] text-ink2 underline" onClick={onNext}>
                Skip this retry
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
