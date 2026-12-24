"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, EyeOff } from "lucide-react";
import Link from "next/link";

import { useReadingHistory } from "@/components/materials/useReadingHistory";
import { openMaterial } from "@/lib/material-data";
import type { Passage } from "@/lib/materials";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

type Source = { id: string; title: string };
interface Props {
  userId: string;
  courseId: string;
  readings: Source[];
}

const primary = "button-primary min-h-10 cursor-pointer px-3 text-[13px] font-medium disabled:opacity-50";
const secondary = "button-secondary min-h-10 cursor-pointer px-3 text-[13px] font-medium";
const select = "h-10 w-full min-w-0 truncate rounded-lg border border-line bg-surface px-2 text-[13px]";

export default function TeachBack({ courseId, userId, readings }: Props) {
  const { history } = useReadingHistory(userId, courseId);
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState("");
  const [pages, setPages] = useState<Passage[]>([]);
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const recent = history.positions.find((mark) => readings.some((file) => file.id === mark.sourceId));
  const source = readings.find((file) => file.id === (chosen || recent?.sourceId)) ?? readings[0];
  useEffect(() => () => request.current?.abort(), []);

  async function start() {
    setChosen(source.id);
    setPending(true);
    setError("");
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    const signal = controller.signal;
    try {
      const reading = await openMaterial(createBrowserSupabaseClient(), {
        courseId, userId, sourceId: source.id, purpose: "teach-back", signal,
      });
      if (signal.aborted) return;
      if (reading.state !== "ready" || !reading.passages.length) {
        setError("No passage is available here. Check your materials or choose another reading.");
        return;
      }
      // A stale bookmark can only move the selector within this freshly loaded file.
      const unit = history.bookmarks.find((mark) => mark.sourceId === source.id)
        ?? history.positions.find((mark) => mark.sourceId === source.id);
      setIndex(Math.max(0, reading.passages.findIndex((passage) => passage.unitId === unit?.unitId)));
      setPages(reading.passages);
    } catch {
      if (!signal.aborted) setError("Couldn’t load this reading. Please try again.");
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  function finish() {
    request.current?.abort();
    setPending(false);
    setPages([]);
    requestAnimationFrame(() => startButton.current?.focus());
  }

  return (
    <section aria-label="Teach it back" className="flex flex-col gap-3 rounded-xl border border-line-soft bg-rail p-4 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[15px]">
          <BookOpen size={17} aria-hidden className="text-accent-ink" /> Teach it back
        </h3>
        <span className="text-xs text-ink2">About 2 min</span>
      </div>
      {pages.length && source.id === chosen ? (
        <Exercise key={pages[index].unitId} source={source} courseId={courseId} pages={pages} index={index}
          move={setIndex} finish={finish} />
      ) : (
        <>
          <p className="m-0 leading-relaxed text-ink2">
            Read a passage, cover it and explain the idea in your own words. Then compare the two.
          </p>
          <select aria-label="Choose a reading" className={select} value={source.id} disabled={pending}
            onChange={(e) => { setChosen(e.target.value); setError(""); }}>
            {readings.map((file) => <option key={file.id} value={file.id}>{file.title}</option>)}
          </select>
          {error && <p role="alert" className="m-0 text-amber">{error}{" "}
            <Link className="font-medium underline" href={`/app/courses/${courseId}/materials`}>Materials</Link>
          </p>}
          <div className="flex items-center gap-3">
            <button type="button" className={primary} ref={startButton} disabled={pending} onClick={start}>
              {pending ? "Opening…" : "Read a passage"}
            </button>
            {pending && <button type="button" className={secondary} onClick={finish}>Cancel</button>}
          </div>
        </>
      )}
    </section>
  );
}

function Exercise({ source, courseId, pages, index, move, finish }: {
  source: Source; courseId: string; pages: Passage[]; index: number; move: (next: number) => void; finish: () => void;
}) {
  const [step, setStep] = useState<"read" | "explain" | "compare">("read");
  const [text, setText] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const passage = pages[index];
  useEffect(() => {
    if (step === "explain") box.current?.focus();
    else title.current?.focus();
  }, [step]);

  return (
    <>
      <h4 ref={title} tabIndex={-1} className="text-[13px] font-semibold wrap-anywhere focus:outline-none">
        {step === "read" ? source.title : step === "explain" ? "How would you explain this to a friend?" : "What did you leave out or get exactly right?"}
      </h4>
      {step === "read" && pages.length > 1 && (
        <select aria-label="Choose a passage" className={select} value={index} onChange={(e) => move(Number(e.target.value))}>
          {pages.map((page, i) => <option key={page.unitId} value={i}>
            {[`Passage ${i + 1}`, page.location, page.heading].filter(Boolean).join(" · ")}
          </option>)}
        </select>
      )}
      {step === "explain" && (
        <div className="flex flex-col gap-1.5">
          <textarea ref={box} aria-label="Your explanation" aria-describedby="explanation-note"
            rows={4} maxLength={3000} value={text} onChange={(e) => setText(e.target.value)}
            className="rounded-lg border border-line bg-surface px-3 py-2 text-base leading-relaxed focus:border-accent sm:text-sm"
            placeholder="The idea is… For example…" autoComplete="off" />
          <p id="explanation-note" className="m-0 text-xs leading-relaxed text-ink2">Only you compare this. Your explanation stays on this page.</p>
        </div>
      )}
      {step === "compare" && (
        <div>
          <p className="m-0 mb-1 text-xs font-medium text-accent-ink">Your explanation</p>
          <p className="m-0 leading-relaxed whitespace-pre-wrap wrap-anywhere">{text}</p>
        </div>
      )}
      {step !== "explain" && (
        <div className="rounded-lg border border-line-soft bg-surface p-3">
          <p className="m-0 mb-1 text-xs font-medium wrap-anywhere text-ink2">
            {[step === "compare" ? source.title : "Original passage", passage.location, passage.heading].filter(Boolean).join(" · ")}
          </p>
          <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">{passage.text}</p>
          {step === "compare" && (
            <Link prefetch={false} target="_blank" rel="noopener noreferrer"
              href={`/app/courses/${encodeURIComponent(courseId)}?${new URLSearchParams({ source: source.id, unit: passage.unitId })}`}
              className="mt-1 inline-flex min-h-9 items-center gap-1 font-medium text-accent-ink hover:underline">
              Ask about this passage <ArrowUpRight size={14} aria-hidden />
              <span className="sr-only"> in a new tab</span>
            </Link>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {step === "read" ? (
          <button type="button" className={primary} onClick={() => setStep("explain")}>
            <EyeOff size={15} aria-hidden /> Cover passage
          </button>
        ) : step === "explain" ? (
          <>
            <button type="button" className={primary} disabled={!text.trim()} onClick={() => setStep("compare")}>Compare</button>
            <button type="button" className={secondary} onClick={() => setStep("read")}>Read again</button>
          </>
        ) : (
          <>
            <button type="button" className={primary} onClick={() => setStep("explain")}>Revise</button>
            {index + 1 < pages.length && <button type="button" className={secondary} onClick={() => move(index + 1)}>Next passage</button>}
          </>
        )}
        <button type="button" className="ml-auto min-h-10 cursor-pointer font-semibold text-accent-ink hover:underline" onClick={finish}>Finish</button>
      </div>
    </>
  );
}
