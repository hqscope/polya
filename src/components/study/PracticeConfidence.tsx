import { useId, useState, type ReactNode } from "react";

import MathText from "@/components/MathText";
import type { Confidence, confidenceSummary } from "@/lib/practice-confidence";
import type { PracticeItem } from "@/lib/practice-set";

const labels = { unsure: "Unsure", sure: "Confident" };

// Tapping a selected answer again clears it. This sits outside the answer fields.
export function ConfidencePicker({ value, disabled, onChange }: {
  value?: Confidence;
  disabled: boolean;
  onChange: (value?: Confidence) => void;
}) {
  return (
    <div role="group" aria-label="How sure are you?" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
      <span className="text-ink2">How sure are you? <span className="text-[12px]">(optional)</span></span>
      <div className="flex gap-1.5">
        {(["unsure", "sure"] as const).map((choice) => (
          <button key={choice} type="button" disabled={disabled} aria-pressed={value === choice}
            onClick={() => onChange(value === choice ? undefined : choice)}
            className="min-h-10 cursor-pointer rounded-lg border border-line px-3 font-medium text-ink2 hover:bg-rail disabled:opacity-50 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-ink">
            {labels[choice]}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ConfidenceRecap({ summary, reviewing, toggle }: {
  summary: ReturnType<typeof confidenceSummary>;
  reviewing: boolean;
  toggle: () => void;
}) {
  if (!summary.sure.total && !summary.unsure.total) return null;
  return (
    <section aria-label="Confidence check" className="flex flex-col gap-2 rounded-[10px] border border-line-soft px-4 py-3 text-[13px]">
      <h3 className="m-0 text-[14px]">Confidence check</h3>
      {(["sure", "unsure"] as const).map((choice) => (
        summary[choice].total > 0 ? (
          <div key={choice} className="flex flex-wrap justify-between gap-x-3 text-ink2">
            {labels[choice]}
            <span className="font-medium text-ink tabular-nums">{summary[choice].right} of {summary[choice].total} correct</span>
          </div>
        ) : null
      ))}
      {summary.revisit.size > 0 && (
        <>
          <p className="m-0 leading-relaxed text-ink2">
            {summary.sure.right < summary.sure.total
              ? summary.unsure.right > 0
                ? "Try the questions you felt sure about but missed, plus the ones you got right while unsure."
                : "Find the step you missed on answers you felt sure about."
              : "Try explaining the answers you got right while feeling unsure."}
          </p>
          <button type="button" className="button-secondary mt-1 min-h-10 cursor-pointer self-start"
            aria-pressed={reviewing} onClick={toggle}>
            {reviewing ? "Show all questions" : `Explain from memory (${summary.revisit.size})`}
          </button>
        </>
      )}
    </section>
  );
}

export function ConfidenceReflection({ question, prediction, children }: {
  question: PracticeItem;
  prediction?: Confidence;
  children: ReactNode;
}) {
  const [revealed, setRevealed] = useState(false);
  const id = useId();
  if (!prediction) return children;
  return (
    <div className="flex flex-col gap-3 text-[13px] leading-relaxed">
      <div hidden={revealed} className="whitespace-pre-line wrap-anywhere">
        <MathText text={question.stem} />
        {question.parts.map((part, index) => (
          <div className="mt-2" key={index}>
            <MathText text={part.prompt} />
            {"options" in part && (
              <ol className="mt-1 list-[upper-alpha] pl-6">
                {part.options.map((option, i) => <li key={i}><MathText text={option} /></li>)}
              </ol>
            )}
          </div>
        ))}
      </div>
      <label className="flex flex-col gap-2 font-medium">
        {prediction === "sure"
          ? "You felt confident. Which step would you change, and why?"
          : "You were right but unsure. How can you check your reasoning?"}
        <textarea rows={3} maxLength={1000} autoComplete="off" spellCheck={false}
          className="min-w-0 resize-y rounded-lg border border-line bg-surface px-3 py-2 text-[14px] font-normal focus:outline-accent"
          placeholder="Explain it here or out loud." aria-describedby={id + "-privacy"} />
      </label>
      <p id={id + "-privacy"} className="m-0 text-[12px] text-ink2">
        This scratch space clears when you close the question. It won’t be graded.
      </p>
      <button type="button" className="button-secondary min-h-10 cursor-pointer self-start"
        aria-expanded={revealed} aria-controls={id} onClick={() => setRevealed(!revealed)}>
        {revealed ? "Hide checked answer" : "Show checked answer"}
      </button>
      <div id={id} hidden={!revealed}>{revealed ? children : null}</div>
    </div>
  );
}
