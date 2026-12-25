"use client";

import { Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import MathText from "@/components/MathText";
import { printSources } from "@/components/study/question-sources";
import type { MissedQuestion } from "@/lib/missed-questions";
import styles from "./PrintMissed.module.css";

type Part = MissedQuestion["parts"][number];

const WORK_MM: Record<Part["kind"], number> = { numeric: 45, mc: 25, select_all: 25, free_response: 75 };

function PrintedPart({ part, label }: { part: Part; label: string }) {
  return (
    <>
      <p className={styles.text}>
        {label}<MathText text={part.prompt} />
        {part.kind === "free_response" ? ` (${part.points} point${part.points === 1 ? "" : "s"})` : ""}
        {part.kind === "select_all" ? " Choose all that apply." : ""}
      </p>
      {"options" in part ? (
        <ul className={styles.options}>
          {part.options.map((option, i) => (
            <li key={i}>
              <span className={`${styles.mark} ${part.kind === "mc" ? styles.round : ""}`} />
              <span><MathText text={option} /></span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={styles.work} style={{ minHeight: `${WORK_MM[part.kind]}mm` }}>My work</div>
    </>
  );
}

function PrintedQuestion({ question: { number, stem, parts }, sources }: { question: MissedQuestion; sources: string[] }) {
  const [first, ...rest] = parts;
  const label = (i: number) => (parts.length > 1 ? `${i ? `Question ${number}, part` : "Part"} ${i + 1}. ` : "");
  return (
    <section className={styles.question}>
      <div className={styles.keep}>
        <h2>Question {number}</h2>
        {sources.length ? <p className={styles.sources}>From {sources.join("; ")}</p> : null}
        <div className={styles.text}><MathText text={stem} /></div>
        {first ? <PrintedPart part={first} label={label(0)} /> : null}
      </div>
      {rest.map((part, i) => (
        <div key={i} className={styles.keep}><PrintedPart part={part} label={label(i + 1)} /></div>
      ))}
    </section>
  );
}

/** Prints the questions with room to work. Mount it while the review sheet is open: the pages have to be ready before the click. */
export default function PrintMissed({ items }: { items: readonly MissedQuestion[] }) {
  const [sources, setSources] = useState<Record<string, string[]> | "failed" | null>(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const holder = useRef<HTMLDivElement>(null);
  const ids = items.map((item) => item.id).join();
  const pages = sources && sources !== "failed" ? sources : null;

  useEffect(() => {
    let cancelled = false;
    Promise.all([printSources(ids.split(",")), import("@/lib/math-engine")]).then(
      ([found]) => { if (!cancelled) setSources(found ?? "failed"); },
      () => { if (!cancelled) setSources("failed"); },
    );
    return () => { cancelled = true; };
  }, [ids, attempt]);

  useEffect(() => {
    if (!pages) return;
    let cancelled = false;
    // The layout asks for the math fonts; wait for them.
    void holder.current?.offsetHeight;
    void document.fonts.ready.then(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, [pages]);

  return (
    <div className="flex flex-col items-start gap-2 border-t border-line pt-3">
      <p className="m-0 leading-relaxed text-ink2">
        Try {items.length === 1 ? "this question" : `these ${items.length} questions`} again on paper, with where each came from
        and room to work. Answers and your notes aren’t printed.
      </p>
      {sources === "failed" ? (
        <p role="alert" className="m-0 text-danger">
          Couldn’t get the pages ready.{" "}
          <button type="button" className="min-h-8 cursor-pointer font-semibold underline"
            onClick={() => { setSources(null); setAttempt(attempt + 1); }}>Try again</button>
        </p>
      ) : (
        <button type="button" aria-disabled={!ready} onClick={() => { if (ready) window.print(); }}
          className="button-secondary min-h-10 cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-60">
          <Printer size={15} aria-hidden /> {ready ? "Print or save as PDF" : "Getting pages ready…"}
        </button>
      )}
      {pages ? createPortal(
        <div ref={holder} aria-hidden className={styles.holder}>
          <div className={styles.paper}>
            <h1>Missed questions</h1>
            <p className={styles.intro}>
              Work from memory first, then check the source. Printed {new Date().toLocaleDateString(undefined, { dateStyle: "long" })}.
            </p>
            {items.map((item) => <PrintedQuestion key={item.id} question={item} sources={pages[item.id] ?? []} />)}
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
