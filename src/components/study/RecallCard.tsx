"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useReducer, useRef, useState } from "react";

import { emptyCard, readyToRecall, updateCard } from "@/lib/recall-card";

const field = "mt-1 block w-full min-w-0 resize-y rounded-lg border border-line bg-surface px-3 py-2 text-base leading-relaxed font-normal focus:outline-accent sm:text-sm";
const action = "min-h-10 cursor-pointer font-semibold text-accent-ink hover:underline";
const primary = "button-primary min-h-10 cursor-pointer disabled:opacity-50";
const prose = "m-0 whitespace-pre-wrap wrap-anywhere";

export default function RecallCard() {
  const [card, dispatch] = useReducer(updateCard, emptyCard);
  const [clearing, setClearing] = useState(false);
  const id = useId();
  const panel = useRef<HTMLDetailsElement>(null);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const response = useRef<HTMLTextAreaElement>(null);
  const compare = useRef<HTMLHeadingElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const { step, question, note, answer } = card;

  useEffect(() => {
    if (!panel.current?.open) return;
    if (clearing) keep.current?.focus();
    else if (step === "write") prompt.current?.focus();
    else if (step === "recall") response.current?.focus();
    else compare.current?.focus();
  }, [step, clearing]);

  return (
    <details ref={panel} className="group/card">
      <summary className={"flex list-none items-center gap-1 " + action}>
        Test yourself after studying
        <ChevronDown size={14} aria-hidden className="shrink-0 group-open/card:rotate-180" />
      </summary>
      <div className="flex min-w-0 flex-col gap-3 pb-1 text-[13px] leading-relaxed">
        {clearing ? (
          <>
            <p id={id + "-clear"} className="m-0">Clear your question, note and answer?</p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" ref={keep} className="button-secondary min-h-10" aria-describedby={id + "-clear"}
                onClick={() => setClearing(false)}>Keep card</button>
              <button type="button" className={action} onClick={() => {
                dispatch({ type: "clear" });
                setClearing(false);
              }}>Clear all</button>
            </div>
          </>
        ) : (
          <>
            <p id={id + "-privacy"} className="m-0 text-ink2">
              This card stays on this page. Reloading clears it. Your partner won’t receive it.
            </p>
            {step === "write" ? (
              <>
                <label className="font-semibold">
                  Your question
                  <textarea ref={prompt} rows={2} maxLength={500} className={field} autoComplete="off" spellCheck={false}
                    aria-describedby={id + "-privacy"} placeholder="Which step did we explain differently?"
                    value={question} onChange={(e) => dispatch({ type: "change", field: "question", value: e.target.value })} />
                </label>
                <label className="font-semibold">
                  One point to check
                  <textarea rows={3} maxLength={1500} className={field} autoComplete="off" spellCheck={false}
                    placeholder="Write a key step or example in your own words."
                    value={note} onChange={(e) => dispatch({ type: "change", field: "note", value: e.target.value })} />
                </label>
              </>
            ) : (
              <p className={prose + " font-semibold"} id={id + "-question"}>{question}</p>
            )}
            {step === "recall" && (
              <label className="font-semibold">
                Your answer from memory
                <textarea ref={response} rows={4} maxLength={3000} className={field} autoComplete="off" spellCheck={false}
                  aria-describedby={id + "-question"} value={answer}
                  onChange={(e) => dispatch({ type: "change", field: "answer", value: e.target.value })} />
              </label>
            )}
            {step === "compare" && (
              <>
                <h4 ref={compare} tabIndex={-1} className="m-0 text-sm">What did you remember or leave out?</h4>
                <div className="rounded-lg border border-line-soft bg-surface p-3">
                  <p className="m-0 mb-1 font-semibold text-accent-ink">Your answer</p>
                  <p className={prose}>{answer}</p>
                  <p className="mt-3 mb-1 border-t border-line pt-3 font-semibold text-accent-ink">Your note</p>
                  <p className={prose}>{note}</p>
                </div>
                <p className="m-0 text-ink2">Check any differences against a source your course allows.</p>
              </>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {step === "write" ? (
                <button type="button" className={primary} disabled={!readyToRecall(card)}
                  onClick={() => dispatch({ type: "hide" })}>Hide my note</button>
              ) : (
                <>
                  {step === "recall" ? (
                    <button type="button" className={primary} disabled={!answer.trim()}
                      onClick={() => dispatch({ type: "compare" })}>Compare with my note</button>
                  ) : (
                    <button type="button" className={primary} onClick={() => dispatch({ type: "retry" })}>Try again</button>
                  )}
                  <button type="button" className={action} onClick={() => dispatch({ type: "edit" })}>Edit card</button>
                </>
              )}
              {(question || note || answer) && (
                <button type="button" className={action + " ml-auto"} onClick={() => setClearing(true)}>Clear card</button>
              )}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
