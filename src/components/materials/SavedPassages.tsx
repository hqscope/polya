"use client";

import { Bookmark, ChevronDown, ChevronRight, Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { courseMatches, courseWords } from "@/lib/course-search";
import { savedPassages, type SavedPassage } from "@/lib/material-data";
import { readHistory, type ReadingMark } from "@/lib/reading-history";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

interface Props {
  userId: string;
  courseId: string;
  bookmarks: ReadingMark[];
  open: (button: HTMLButtonElement, sourceId: string, unitId: string) => void;
}

const PAGE_SIZE = 10;

function PassageList({ userId, courseId, bookmarks, open }: Props) {
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ snapshot: string; rows: SavedPassage[] | null }>();
  const list = useRef<HTMLUListElement>(null);
  // Reading position changes rebuild the history object. Only changes to
  // bookmarks should reload this list or disturb focus when the reader closes.
  const snapshot = JSON.stringify({ bookmarks });
  useEffect(() => {
    function refresh() {
      if (document.visibilityState !== "visible") return;
      setResult(undefined);
      setAttempt((n) => n + 1);
    }
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    savedPassages(createBrowserSupabaseClient(), {
      userId, courseId, bookmarks: readHistory(snapshot).bookmarks, signal,
    }).then((rows) => { if (!signal.aborted) setResult({ snapshot, rows }); })
      .catch(() => { if (!signal.aborted) setResult({ snapshot, rows: null }); });
    return () => controller.abort();
  }, [userId, courseId, snapshot, attempt]);

  if (!result || result.snapshot !== snapshot) return <p role="status" className="px-4 py-3 text-[13px] text-ink2">Finding your passages…</p>;
  if (!result.rows) return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2 text-[13px] text-ink2">
      Couldn’t check these passages. Your bookmarks are still saved.
      <button type="button" onClick={() => { setResult(undefined); setAttempt((n) => n + 1); }}
        className="min-h-10 cursor-pointer font-semibold text-accent-ink">Try again</button>
    </div>
  );
  const words = courseWords(text);
  const matches = result.rows.filter((row) => courseMatches(words, row.title, row.group, row.heading, row.location, "Passage " + row.number));
  const missing = bookmarks.length - result.rows.length;
  return (
    <>
      {result.rows.length > 0 && <>
        <label className="mx-3 flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 focus-within:border-accent">
          <Search size={16} aria-hidden className="shrink-0 text-ink2" />
          <input type="search" aria-label="Search saved passages" placeholder="File, heading, page or time"
            autoComplete="off" spellCheck={false} maxLength={120} value={text}
            onChange={(e) => {
              setText(e.target.value);
              setLimit(PAGE_SIZE);
              if (list.current) list.current.scrollTop = 0;
            }}
            className="min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" />
        </label>
        <p role="status" className="px-4 py-2 text-[12px] text-ink2">
          {matches.length ? `${matches.length} ${matches.length === 1 ? "passage" : "passages"} · Recently saved first` : "No matches. Try another search."}
        </p>
        <ul ref={list} aria-label="Saved passage results" className="max-h-72 overflow-y-auto overscroll-contain">
          {matches.slice(0, limit).map((row) => (
            <li key={row.sourceId + row.unitId} className="border-t border-line-soft">
              <button type="button" className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left hover:bg-rail focus-visible:bg-rail"
                onClick={(e) => open(e.currentTarget, row.sourceId, row.unitId)}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[12px] font-medium text-accent-ink">
                    <span className="min-w-0 flex-1 truncate">{[row.title, row.group].filter(Boolean).join(" · ")}</span>
                    <span className="shrink-0 text-ink2 tabular-nums"><span className="sr-only">Passage </span>#{row.number}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-[14px] font-semibold wrap-anywhere">
                    {[row.location, row.heading].filter(Boolean).join(" · ") || "Open passage"}
                  </span>
                </span>
                <ChevronRight size={15} aria-hidden className="shrink-0 text-ink2" />
              </button>
            </li>
          ))}
        </ul>
        {matches.length > limit && (
          <button type="button" className="min-h-10 w-full cursor-pointer border-t border-line-soft text-[13px] font-semibold text-accent-ink"
            onClick={() => {
              setLimit(limit + PAGE_SIZE);
              requestAnimationFrame(() => list.current?.querySelectorAll("button")[limit]?.focus());
            }}>
            Show {Math.min(PAGE_SIZE, matches.length - limit)} more
          </button>
        )}
      </>}
      {missing > 0 && <p className="border-t border-line-soft px-4 py-3 text-[12px] text-ink2">
        {missing} saved {missing === 1 ? "passage is" : "passages are"} unavailable in the current files or study mode.
      </p>}
    </>
  );
}

export default function SavedPassages({ children, revision, ...props }: Props & { children: ReactNode; revision: number }) {
  const [view, setView] = useState<"By file" | "All passages">("By file");
  return (
    <details className="group rounded-xl border border-line bg-surface"
      onToggle={(e) => { if (!e.currentTarget.open) setView("By file"); }}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-[13px] font-semibold [&::-webkit-details-marker]:hidden">
        <Bookmark size={15} aria-hidden fill="currentColor" className="text-accent-ink" />
        Saved passages <span className="text-ink2 tabular-nums">{props.bookmarks.length}</span>
        <ChevronDown aria-hidden size={16} className="ml-auto group-open:rotate-180" />
      </summary>
      <div role="group" aria-label="Saved passage view" className="mx-3 mb-2 flex gap-1 rounded-lg bg-rail p-1">
        {(["By file", "All passages"] as const).map((label) => (
          <button key={label} type="button" aria-pressed={view === label} onClick={() => setView(label)}
            className="min-h-9 flex-1 cursor-pointer rounded-md text-[13px] font-medium text-ink2 aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-card">
            {label}
          </button>
        ))}
      </div>
      {view === "By file" ? children : <PassageList key={revision} {...props} />}
    </details>
  );
}
