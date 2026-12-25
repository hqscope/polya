"use client";

import { useEffect, useId, useRef, useState } from "react";

import RichText from "@/components/chat/RichText";
import MathText, { MathSpan } from "@/components/MathText";
import type { VisualCallbacks } from "@/components/visuals/Visual";
import { gradePart, type PartResponse } from "../../../supabase/functions/_shared/study-grade.ts";
import { expressionToLatex } from "../../../supabase/functions/_shared/study-expr.ts";
import { quizItemKey, type QuizItem, type QuizOption, type QuizSpec } from "../../../supabase/functions/_shared/visuals.ts";

export default function Quiz({ spec, callbacks }: { spec: QuizSpec; callbacks: VisualCallbacks }) {
  const answered = useRef(new Set<number>());
  const record = (index: number, correct: boolean) => {
    callbacks.onInteract();
    if (answered.current.has(index)) return;
    answered.current.add(index);
    callbacks.onQuizAnswer(index, correct);
  };
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {spec.items.map((item, i) => (
        <li key={i}>
          <QuizQuestion item={item} number={i + 1} total={spec.items.length} onGraded={(c) => record(i, c)} callbacks={callbacks} />
        </li>
      ))}
    </ol>
  );
}

type Verdict = { correct: boolean } | { problem: string } | null;

function QuizQuestion({
  item,
  number,
  total,
  onGraded,
  callbacks,
}: {
  item: QuizItem;
  number: number;
  total: number;
  onGraded: (correct: boolean) => void;
  callbacks: VisualCallbacks;
}) {
  const [typed, setTyped] = useState("");
  const [choice, setChoice] = useState<number | null>(null);
  const [choices, setChoices] = useState<number[]>([]);
  const [verdict, setVerdict] = useState<Verdict>(null);
  const inputId = useId();
  const name = useId();
  const missed = verdict !== null && "correct" in verdict && !verdict.correct;
  const [explained, setExplained] = useState(false);
  const explanation = useRef<HTMLDivElement>(null);

  // The button just used is gone, so carry on from the explanation.
  useEffect(() => {
    if (explained) explanation.current?.focus({ preventScroll: true });
  }, [explained]);

  const response = (): PartResponse | null => {
    switch (item.type) {
      case "numeric":
        return typed.trim() ? { kind: "numeric", answer: typed } : null;
      case "mc":
        return choice === null ? null : { kind: "mc", choice };
      case "select_all":
        return { kind: "select_all", choices };
    }
  };
  const check = () => {
    const answer = response();
    if (!answer) {
      setVerdict({ problem: item.type === "numeric" ? "Type an answer first." : "Pick an answer first." });
      return;
    }
    const result = gradePart(quizItemKey(item), answer, { question: { stem: "", prompt: item.prompt } });
    if (!result.ok) {
      setVerdict({ problem: result.message });
      return;
    }
    setVerdict({ correct: result.correct });
    if (result.correct) setExplained(true);
    onGraded(result.correct);
  };

  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-1.5 p-0 text-[13.5px] text-ink">
        {total > 1 ? <span className="mr-1.5 text-[12px] font-semibold text-ink3">{number}.</span> : null}
        <RichText
          text={item.prompt}
          onCite={callbacks.onCite}
          activeCitation={callbacks.activeCitation}
          className="inline text-[13.5px] leading-relaxed"
        />
      </legend>
      {item.type === "numeric" ? (
        <div className="flex items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            Your answer
          </label>
          <input
            id={inputId}
            type="text"
            autoComplete="off"
            value={typed}
            disabled={explained}
            onChange={(e) => {
              setTyped(e.target.value);
              setVerdict(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                check();
              }
            }}
            placeholder="Your answer"
            className="w-44 rounded-md border border-line bg-surface px-2 py-1 text-[13.5px] text-ink"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {item.options.map((option, j) => (
            <label key={j} className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-[13.5px] text-ink hover:bg-line-soft">
              {item.type === "mc" ? (
                <input type="radio" name={name} checked={choice === j} disabled={explained} onChange={() => { setChoice(j); setVerdict(null); }} className="mt-1 accent-accent" />
              ) : (
                <input
                  type="checkbox"
                  checked={choices.includes(j)}
                  disabled={explained}
                  onChange={(e) => {
                    setChoices((prev) => (e.target.checked ? [...prev, j] : prev.filter((c) => c !== j)));
                    setVerdict(null);
                  }}
                  className="mt-1 accent-accent"
                />
              )}
              <OptionText option={option} />
            </label>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!explained ? (
          <button
            type="button"
            onClick={check}
            className="rounded-md bg-btn px-3 py-1.5 text-[12.5px] font-medium text-btn-text hover:bg-btn-hover"
          >
            Check
          </button>
        ) : null}
        {missed && !explained ? (
          <button type="button" onClick={() => setExplained(true)}
            className="rounded-md border border-line px-3 py-1.5 text-[12.5px] text-ink2 hover:bg-line-soft">
            Show why
          </button>
        ) : null}
        <div aria-live="polite" className="text-[13px]">
          {verdict && "problem" in verdict ? <span className="text-ink2">{verdict.problem}</span> : null}
          {verdict && "correct" in verdict ? (
            <span className={verdict.correct ? "font-semibold text-accent-ink" : "font-semibold text-amber"}>
              {verdict.correct ? "Correct." : explained ? "Not quite." : "Not quite. Have another go."}
            </span>
          ) : null}
        </div>
      </div>
      {explained ? (
        <div ref={explanation} tabIndex={-1} className="flex flex-col items-start gap-1.5 rounded-md bg-rail px-3 py-2 outline-none">
          <RichText
            text={item.explanation}
            onCite={callbacks.onCite}
            activeCitation={callbacks.activeCitation}
            className="text-[13px] leading-relaxed text-ink2"
          />
        </div>
      ) : null}
    </fieldset>
  );
}

function OptionText({ option }: { option: QuizOption }) {
  if (option.text.trim()) return <span><MathText text={option.text} /></span>;
  const latex = expressionToLatex(option.expr);
  return latex.ok ? <MathSpan tex={latex.latex} /> : <span className="font-mono">{option.expr}</span>;
}
