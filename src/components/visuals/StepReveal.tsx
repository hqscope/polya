"use client";

import { useState } from "react";

import RichText from "@/components/chat/RichText";
import type { VisualCallbacks } from "@/components/visuals/Visual";
import type { StepRevealSpec } from "../../../supabase/functions/_shared/visuals.ts";

export default function StepReveal({ spec, callbacks }: { spec: StepRevealSpec; callbacks: VisualCallbacks }) {
  const steps = spec.final ? [...spec.steps, { ...spec.final, final: true }] : spec.steps;
  const [shown, setShown] = useState(1);
  const reveal = (count: number) => {
    callbacks.onInteract();
    setShown(Math.min(steps.length, count));
  };

  return (
    <div className="flex flex-col gap-2">
      <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-live="polite">
        {steps.slice(0, shown).map((step, i) => (
          <li key={i} className="rounded-md border border-line-soft bg-rail px-3 py-2">
            <div className="text-[12px] font-semibold uppercase tracking-[0.04em] text-ink3">
              {"final" in step ? "Result" : `Step ${i + 1} of ${spec.steps.length}`}
            </div>
            <div className="text-[13.5px] font-semibold text-ink">{step.title}</div>
            <RichText
              text={step.body}
              onCite={callbacks.onCite}
              activeCitation={callbacks.activeCitation}
              className="text-[13.5px] leading-relaxed text-ink"
            />
          </li>
        ))}
      </ol>
      {shown < steps.length ? (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => reveal(shown + 1)}
            className="rounded-md bg-btn px-3 py-1.5 text-[12.5px] font-medium text-btn-text hover:bg-btn-hover"
          >
            {shown + 1 === steps.length && spec.final ? "Show the result" : "Next step"}
          </button>
          <button
            type="button"
            onClick={() => reveal(steps.length)}
            className="rounded-md border border-line px-3 py-1.5 text-[12.5px] text-ink2 hover:bg-line-soft"
          >
            Show all
          </button>
        </div>
      ) : null}
    </div>
  );
}
