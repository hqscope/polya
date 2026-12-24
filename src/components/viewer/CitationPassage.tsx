"use client";

import { ArrowDown, ArrowUp, CornerUpLeft, Search, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { stepMatch } from "@/lib/chat-find";
import { passageFocus } from "@/lib/citation-reader";

const action = "inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center gap-1 rounded-md text-[12px] font-medium text-accent-ink hover:bg-accent-soft disabled:cursor-default disabled:opacity-40";

export default function CitationPassage({ text, snippet }: { text: string; snippet: string }) {
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const hit = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const help = useId();
  const { excerpt, highlight, count } = passageFocus(text, snippet, query, index);
  const start = highlight?.start;

  // Keep the conversation behind the rail or sheet completely still.
  function reveal() {
    const box = pane.current;
    if (!box) return;
    const target = hit.current;
    if (!target) {
      box.scrollTop = 0;
      return;
    }
    const rect = target.getBoundingClientRect();
    box.scrollTop += rect.top - box.getBoundingClientRect().top - Math.max(16, (box.clientHeight - rect.height) / 2);
  }

  useLayoutEffect(() => {
    if (!query.trim() || start !== undefined) reveal();
  }, [start, query, finding]);

  function close() {
    setFinding(false);
    setQuery("");
    setIndex(0);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  function step(direction: 1 | -1) {
    if (count === 1) reveal();
    else setIndex(stepMatch(index, count, direction));
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-card"
      onKeyDownCapture={(event) => {
        // The next Escape can close the containing sheet.
        if (!finding || event.nativeEvent.isComposing || event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        close();
      }}>
      {finding ? (
        <div className="shrink-0 border-b border-line-soft px-2 py-1.5">
          <input type="text" autoFocus autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            aria-label="Find in this passage" aria-describedby={help} placeholder="Find in this passage"
            className="min-h-9 w-full min-w-0 rounded-md border border-line bg-rail px-2.5 text-base text-ink lg:text-[13px]"
            maxLength={240} value={query}
            onChange={(event) => { setIndex(0); setQuery(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              step(event.shiftKey ? -1 : 1);
            }} />
          <span id={help} className="sr-only">Enter moves to the next match. Shift and Enter move back. Escape closes search.</span>
          <div className="mt-1 flex flex-wrap items-center">
            <span role="status" aria-atomic="true" className="mr-auto pl-1 text-[12px] text-ink2 tabular-nums">
              {count ? <>{index + 1} of {count}<span className="sr-only"> matches</span></> : query.trim() ? "No match" : null}
            </span>
            <button type="button" className={action} aria-label="Previous match in passage" title="Previous (Shift + Enter)"
              disabled={count < 2} onClick={() => step(-1)}><ArrowUp size={16} aria-hidden /></button>
            <button type="button" className={action} aria-label="Next match in passage" title="Next (Enter)"
              disabled={count < 2} onClick={() => step(1)}><ArrowDown size={16} aria-hidden /></button>
            <button type="button" className={action} aria-label="Close passage search" title="Close search (Esc)"
              onClick={close}><X size={16} aria-hidden /></button>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-1 border-b border-line-soft px-2 py-0.5">
          <button type="button" className={action + " px-1.5"} onClick={() => {
            reveal();
            (hit.current ?? pane.current)?.focus({ preventScroll: true });
          }}>
            <CornerUpLeft size={14} aria-hidden />{excerpt ? "Back to excerpt" : "Back to top"}
          </button>
          <button ref={trigger} type="button" className={action + " px-1.5"} onClick={() => setFinding(true)}
            aria-label="Find in this passage"><Search size={14} aria-hidden />Find</button>
        </div>
      )}
      <div ref={pane} tabIndex={0} role="region" aria-label="Source passage"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 focus-visible:outline-offset-[-3px]">
        <p className="m-0 text-[13px] leading-[1.7] whitespace-pre-wrap text-ink2 [overflow-wrap:anywhere]">
          {highlight ? (
            <>
              {text.slice(0, highlight.start)}
              <mark ref={hit} tabIndex={-1} className={query.trim() ? "rounded-sm bg-accent text-on-accent" : "bg-accent-soft font-medium text-ink"}>
                {text.slice(highlight.start, highlight.end)}
              </mark>
              {text.slice(highlight.end)}
            </>
          ) : text}
        </p>
      </div>
    </div>
  );
}
