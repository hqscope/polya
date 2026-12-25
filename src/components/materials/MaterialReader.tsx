"use client";

import { Bookmark, ChevronLeft, ChevronRight, ExternalLink, Maximize2, MessageCircle, Minimize2, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { openMaterial, type Reading } from "@/lib/material-data";
import { materialGroup, passageSearch, type Material, type Passage } from "@/lib/materials";
import { BOOKMARK_LIMIT, readingLocation } from "@/lib/reading-history";
import { readerPage, READER_PAGE_SIZE as PAGE_SIZE, type Navigation } from "@/lib/reader-navigation";
import { loadReaderPreferences, type ReaderPreferences } from "@/lib/reader-preferences";
import { ReaderSettings, readingStyle } from "./ReaderSettings";
import { ReaderJump } from "./ReaderJump";
import { useReaderPosition } from "./useReaderPosition";
import type { useReadingHistory } from "./useReadingHistory";

const iconButton = "inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-bg hover:text-ink disabled:cursor-default disabled:opacity-35";

function highlighted(text: string, pattern: RegExp | null) {
  if (!pattern) return text;
  return text.split(pattern).map((part, index) => index % 2
    ? <mark key={index} className="rounded-sm bg-amber-soft font-semibold text-ink">{part}</mark>
    : part);
}

function passageTitle(passage: Passage, showNumber: boolean) {
  const title = [passage.location, passage.heading].filter(Boolean).join(" · ");
  const number = `Passage ${passage.ordinal + 1}`;
  if (!title) return number;
  return showNumber ? `${number} · ${title}` : title;
}

interface Place {
  readingHistory: ReturnType<typeof useReadingHistory>;
  initialUnit?: string;
}

type Original = Extract<Reading, { state: "ready" }>["original"];

function ReaderFooter({ original, askPath, children }: { original: Original; askPath?: string; children?: ReactNode }) {
  const label = children ? "sr-only sm:not-sr-only sm:truncate" : "truncate";
  return (
    <footer className={`flex shrink-0 items-center justify-between gap-1 border-t border-line bg-rail sm:gap-3 sm:px-6 ${children
      ? "px-2 pt-1 pb-[max(4px,env(safe-area-inset-bottom))]"
      : "px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] [@media(max-height:400px)]:pt-1 [@media(max-height:400px)]:pb-[max(4px,env(safe-area-inset-bottom))]"}`}>
      {original ? (
        <a href={original.href} target="_blank" rel="noreferrer noopener" title={original.label}
          className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 text-[13px] font-semibold">
          <span className={label}>{original.label}</span>
          <ExternalLink size={16} aria-hidden className="shrink-0" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : null}
      {children}
      {askPath ? (
        <Link prefetch={false} className={children ? iconButton + " sm:w-auto sm:gap-1.5 sm:text-[13px] sm:font-semibold" : "button-primary ml-auto shrink-0"}
          href={askPath} title="Ask about file">
          <MessageCircle size={16} aria-hidden />
          <span className={label}>Ask about file</span>
        </Link>
      ) : null}
    </footer>
  );
}

interface ReaderProps extends Place {
  passages: Passage[];
  original: Original;
  askPath: string;
  sourceId: string;
  preferences: ReaderPreferences;
  focusMode: boolean;
  toolsOpen: boolean;
}

function ReaderText({ passages, original, askPath, sourceId, initialUnit, readingHistory, preferences, focusMode, toolsOpen }: ReaderProps) {
  const [query, setQuery] = useState("");
  const [navigation, setNavigation] = useState<Navigation>(() => ({
    page: readingLocation(passages, initialUnit, PAGE_SIZE).page,
    target: initialUnit ?? passages[0]?.unitId,
    focus: Boolean(initialUnit),
  }));
  const { page, target } = navigation;
  const find = useRef<HTMLInputElement>(null);
  const position = useRef(initialUnit ?? passages[0]?.unitId);
  const { history, update, temporary } = readingHistory;
  const saved = useMemo(() => new Set(history.bookmarks.filter((mark) => mark.sourceId === sourceId)
    .map((mark) => mark.unitId)), [history.bookmarks, sourceId]);
  const marked = useMemo(() => passages.filter((p) => saved.has(p.unitId)), [passages, saved]);
  const unavailable = new Set(saved);
  for (const passage of marked) unavailable.delete(passage.unitId);
  const missing = Boolean(target) && readingLocation(passages, target, PAGE_SIZE).missing;
  const full = history.bookmarks.length >= BOOKMARK_LIMIT;
  // Source passage numbers can skip over omitted text. Distinguish those
  // numbers from progress through the current set of readable passages.
  const hasGaps = useMemo(() => passages.some((p, i) => p.ordinal !== i), [passages]);
  const pattern = useMemo(() => passageSearch(query), [query]);
  const results = useMemo(() => pattern
    ? passages.filter((p) => pattern.test(p.text) || pattern.test(p.heading) || pattern.test(p.location))
    : passages, [passages, pattern]);
  const remember = useCallback((unitId: string) => {
    position.current = unitId;
    update({ kind: "read", sourceId, unitId });
  }, [update, sourceId]);

  const { body, trackScroll, current } = useReaderPosition({
    navigation, remember, searching: Boolean(pattern), focusMode, toolsOpen, preferences,
  });
  const { start, visible, index, previous, next } = readerPage(results, page, current);

  useLayoutEffect(() => {
    if (!focusMode) return;
    const control = toolsOpen ? find.current : body.current;
    control?.focus({ preventScroll: true });
  }, [body, focusMode, toolsOpen]);

  function jump(unitId: string) {
    setQuery("");
    setNavigation({ page: readingLocation(passages, unitId, PAGE_SIZE).page, target: unitId, focus: true });
  }

  function resume(focus = true) {
    const unitId = position.current;
    setQuery("");
    setNavigation({ page: readingLocation(passages, unitId, PAGE_SIZE).page, target: unitId, resume: true, focus });
  }

  function go(page: number) {
    setNavigation({ page, target: pattern ? undefined : passages[page * PAGE_SIZE]?.unitId });
  }

  function search(text: string) {
    if (!text.trim()) return resume(false);
    setQuery(text);
    setNavigation({ page: 0 });
  }

  if (!passages.length) {
    return (
      <>
        <p className="m-5 flex-1 text-[14px] text-ink2">There’s no readable text in this item.</p>
        {original ? <ReaderFooter original={original} /> : null}
      </>
    );
  }

  return (
    <>
      <div id="material-tools" hidden={focusMode && !toolsOpen} className="max-h-[35dvh] shrink-0 overflow-auto overscroll-contain">
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line-soft px-4 py-2 sm:px-6">
          <label className="flex min-w-[140px] flex-1 items-center gap-2 rounded-lg border border-line bg-rail px-3 focus-within:border-accent">
            <Search size={15} aria-hidden="true" className="shrink-0 text-ink2" />
            <input
              ref={find}
              type="search"
              value={query}
              maxLength={120}
              placeholder="Find text"
              aria-label="Find in material"
              onChange={(event) => search(event.target.value)}
              className="h-10 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
          </label>
          {passages.length > 1 ? <ReaderJump passages={passages} current={results[index]} onJump={jump} /> : null}
          <div className="ml-auto flex items-center gap-1">
            <span role="status" className="text-[12px] text-ink2 tabular-nums">
              {results.length > PAGE_SIZE ? `${start + 1}–${start + visible.length} of ` : ""}
              {results.length} passage{results.length === 1 ? "" : "s"}
            </span>
            {results.length > PAGE_SIZE ? (
              <>
                <button type="button" aria-label="Previous passages" className={iconButton} disabled={!page} onClick={() => go(page - 1)}>
                  <ChevronLeft size={17} aria-hidden="true" />
                </button>
                <button type="button" aria-label="Next passages" className={iconButton} disabled={start + PAGE_SIZE >= results.length} onClick={() => go(page + 1)}>
                  <ChevronRight size={17} aria-hidden="true" />
                </button>
              </>
            ) : null}
          </div>
        </div>
        {saved.size || (target && passages[0].unitId !== target) || pattern || temporary || full ? (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-soft bg-rail px-4 py-1 text-[12px] text-ink2 sm:px-6">
            {marked.length ? (
              <select aria-label="Go to saved passage" value="" onChange={(event) => jump(event.target.value)}
                className="h-9 min-w-0 max-w-[min(100%,16rem)] flex-1 cursor-pointer rounded-lg bg-rail font-semibold text-accent-ink">
                <option value="" disabled>Saved passages ({marked.length})</option>
                {marked.map((item) => (
                  <option key={item.unitId} value={item.unitId}>
                    {[`Passage ${item.ordinal + 1}`, item.location, item.heading].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            ) : null}
            {pattern || missing ? (
              <button type="button" className="ml-auto min-h-9 cursor-pointer font-semibold text-accent-ink" onClick={() => missing ? jump(passages[0].unitId) : resume()}>
                {missing ? "Start at beginning" : "Back to reading"}
              </button>
            ) : target && passages[0].unitId !== target ? (
              <button type="button" className="ml-auto min-h-9 cursor-pointer font-semibold text-accent-ink" onClick={() => jump(passages[0].unitId)}>Start at beginning</button>
            ) : null}
            {missing ? <span role="status" className="w-full">The saved passage isn’t available in this copy.</span> : null}
            {unavailable.size ? (
              <button type="button" className="min-h-9 cursor-pointer text-left font-semibold text-accent-ink"
                onClick={() => update({ kind: "removeMissing", sourceId, unitIds: unavailable })}>
                Remove {unavailable.size} unavailable bookmark{unavailable.size === 1 ? "" : "s"}
              </button>
            ) : null}
            {temporary ? <span role="status" className="w-full">Saved places last until you leave this page.</span> : null}
            {full ? <span role="status" className="w-full">Remove a saved passage to make room for another.</span> : null}
          </div>
        ) : null}
      </div>
      <div ref={body} role="region" aria-label="Material text" tabIndex={0} onScroll={trackScroll}
        aria-keyshortcuts={focusMode ? "ArrowLeft ArrowRight" : undefined}
        onKeyDown={(event) => {
          if (!focusMode || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
          if (event.target !== event.currentTarget && !(event.target instanceof HTMLElement && event.target.matches("article[data-unit]"))) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          if (window.getSelection()?.isCollapsed === false) return;
          event.preventDefault();
          const destination = event.key === "ArrowRight" ? next : previous;
          if (destination) setNavigation(destination);
        }}
        className="min-h-0 flex-1 overflow-auto overscroll-contain px-5 pb-5 outline-offset-[-2px] focus-visible:outline-accent sm:px-8">
        {visible.map((passage) => (
          <article key={passage.unitId} data-unit={passage.unitId} tabIndex={-1} aria-label={`Passage ${passage.ordinal + 1}`}
            style={readingStyle(preferences)}
            className={`border-b border-line-soft py-5 [@media(max-height:400px)]:py-2 [overflow-wrap:anywhere] last:border-0 focus-visible:rounded-lg focus-visible:outline-accent ${focusMode ? "mx-auto max-w-[68ch]" : ""}`}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2">
              <h3 className={`min-w-0 text-[12px] font-semibold tracking-normal ${target === passage.unitId ? "rounded-md bg-accent-soft px-2 py-1 text-accent-ink" : "text-ink2"}`}>
                {highlighted(passageTitle(passage, hasGaps), pattern)}
              </h3>
              <div className="flex min-w-0 items-center gap-2">
                <Link href={`${askPath}&unit=${encodeURIComponent(passage.unitId)}`} prefetch={false} onClick={() => remember(passage.unitId)}
                  className="inline-flex min-h-10 items-center gap-1 text-[12.5px] font-semibold">
                  <MessageCircle size={13} aria-hidden="true" />
                  Ask about passage <span className="sr-only">{passage.ordinal + 1}</span>
                </Link>
                <button type="button" className={iconButton + " aria-pressed:bg-accent-soft aria-pressed:text-accent-ink"}
                  aria-label={`Save passage ${passage.ordinal + 1}`} aria-pressed={saved.has(passage.unitId)}
                  disabled={full && !saved.has(passage.unitId)}
                  title={saved.has(passage.unitId) ? "Remove saved passage" : "Save passage on this device"}
                  onClick={() => update({ kind: saved.has(passage.unitId) ? "remove" : "bookmark", sourceId, unitId: passage.unitId })}>
                  <Bookmark size={16} aria-hidden fill={saved.has(passage.unitId) ? "currentColor" : "none"} />
                </button>
              </div>
            </div>
            {pattern ? (
              <button type="button" className="mb-1 min-h-8 cursor-pointer text-[12px] font-semibold text-accent-ink"
                onClick={() => jump(passage.unitId)}>Read in context <span className="sr-only">{passage.ordinal + 1}</span></button>
            ) : null}
            <p className="m-0 whitespace-pre-wrap" dir="auto">
              {highlighted(passage.text, pattern)}
            </p>
          </article>
        ))}
        {!results.length ? (
          <div className="flex flex-col items-center gap-3 py-12 text-[14px] text-ink2">
            <p>No passages match that search.</p>
            <button type="button" className="button-secondary" onClick={() => resume()}>Clear search</button>
          </div>
        ) : null}
      </div>
      <ReaderFooter original={original} askPath={askPath}>
        {focusMode ? (
          <div className="mx-auto flex min-w-0 items-center gap-1">
            <button type="button" aria-label="Previous passage" className={iconButton} title="Previous passage (←)"
              disabled={!previous} onClick={() => previous && setNavigation(previous)}>
              <ChevronLeft size={18} aria-hidden />
            </button>
            <div className="min-w-0 text-center text-[12px] font-semibold text-ink2 tabular-nums">
              {results.length ? (
                <>
                  <span>{pattern ? "Match" : hasGaps ? "Position" : "Passage"} {index + 1} of {results.length}</span>
                  <div role="progressbar" aria-label={pattern ? "Search progress" : "Reading progress"}
                    aria-valuemin={0} aria-valuenow={index + 1} aria-valuemax={results.length}
                    className="mt-1 h-1 overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${100 * (index + 1) / results.length}%` }} />
                  </div>
                </>
              ) : "No matches"}
            </div>
            <button type="button" aria-label="Next passage" className={iconButton} title="Next passage (→)"
              disabled={!next} onClick={() => next && setNavigation(next)}>
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        ) : null}
      </ReaderFooter>
    </>
  );
}

interface Props extends Place {
  userId: string;
  courseId: string;
  canvasCourseId: string;
  source: Material;
  onClose: (stale: boolean) => void;
}

export default function MaterialReader({ userId, courseId, canvasCourseId, source, onClose, readingHistory, initialUnit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focusButton = useRef<HTMLButtonElement>(null);
  const [reading, setReading] = useState<Reading | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [preferences, setPreferences] = useState(loadReaderPreferences);
  const [focusMode, setFocusMode] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const readable = reading && reading !== "error" && reading.state === "ready" && reading.passages.length > 0;
  const sourceId = source.id;
  const askPath = `/app/courses/${encodeURIComponent(courseId)}?source=${encodeURIComponent(sourceId)}`;

  useLayoutEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    // Close before React removes the dialog so keyboard focus returns to
    // the row that opened it, including when Escape dismisses the reader.
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    openMaterial(createBrowserSupabaseClient(), { courseId, userId, sourceId, canvasCourseId, signal })
      .then((result) => { if (!signal.aborted) setReading(result); })
      .catch(() => { if (!signal.aborted) setReading("error"); });
    return () => controller.abort();
  }, [courseId, userId, sourceId, canvasCourseId, attempt]);

  function retry() {
    setReading(null);
    setAttempt((n) => n + 1);
  }

  function close() {
    // A changed course policy or reimport can invalidate a previously
    // visible bookmark while the library is open.
    const stale = reading === "error" || (reading !== null && (reading.state !== "ready" ||
      Boolean(initialUnit && !reading.passages.some((row) => row.unitId === initialUnit))));
    onClose(stale);
  }

  function toggleFocus() {
    setToolsOpen(false);
    setFocusMode(!focusMode);
    if (focusMode) focusButton.current?.focus({ preventScroll: true });
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="material-title"
      onCancel={(event) => {
        if (event.currentTarget !== event.target) return;
        event.preventDefault();
        if (toolsOpen) setToolsOpen(false);
        else if (focusMode) toggleFocus();
        else close();
      }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className={`m-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-surface p-0 text-ink backdrop:bg-black/30 ${focusMode ? "" : "sm:h-[min(100dvh,clamp(480px,85dvh,800px))] sm:w-[min(720px,92vw)] sm:rounded-2xl sm:shadow-2xl"}`}
    >
      <div className="flex h-full min-h-0 flex-col motion-safe:animate-fade-up">
        <header className={`flex shrink-0 items-center border-b border-line-soft px-2 sm:gap-1 sm:px-6 ${focusMode ? "py-1" : "py-2 [@media(max-height:400px)]:py-1"}`}>
          <div className="min-w-0 flex-1 px-2 sm:px-0">
            {!focusMode && materialGroup(source) ? (
              <span className="block truncate text-[12px] text-ink2 [@media(max-height:400px)]:hidden">{materialGroup(source)}</span>
            ) : null}
            <h2 id="material-title" title={source.title} className={focusMode ? "truncate text-[14px]" : "line-clamp-2 text-[17px] leading-snug [overflow-wrap:anywhere] [@media(max-height:400px)]:line-clamp-1"}>{source.title}</h2>
          </div>
          {readable ? (
            <>
              {focusMode ? (
                <button type="button" aria-label="Find and saved passages" title="Find and saved passages"
                  aria-controls="material-tools" aria-expanded={toolsOpen}
                  className={iconButton + " aria-expanded:bg-accent-soft aria-expanded:text-accent-ink"}
                  onClick={() => setToolsOpen(!toolsOpen)}>
                  <Search size={18} aria-hidden />
                </button>
              ) : null}
              <ReaderSettings value={preferences} onChange={setPreferences} className={iconButton} />
              <button ref={focusButton} type="button" aria-label="Focus mode" aria-pressed={focusMode}
                title={focusMode ? "Exit focus mode" : "Enter focus mode"} onClick={toggleFocus}
                className={iconButton + " aria-pressed:bg-accent-soft aria-pressed:text-accent-ink sm:w-auto sm:gap-1.5 sm:px-3"}>
                {focusMode ? <Minimize2 size={17} aria-hidden /> : <Maximize2 size={17} aria-hidden />}
                <span className="hidden text-[13px] font-semibold sm:inline">{focusMode ? "Exit focus" : "Focus"}</span>
              </button>
            </>
          ) : null}
          <button type="button" className={iconButton} aria-label="Close material" onClick={close}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        {reading && reading !== "error" && reading.state === "ready" ? (
          <ReaderText passages={reading.passages} original={reading.original} askPath={askPath}
            sourceId={sourceId} readingHistory={readingHistory} initialUnit={initialUnit}
            preferences={preferences} focusMode={focusMode} toolsOpen={toolsOpen} />
        ) : (
          <div role="status" className="mx-auto my-auto flex max-w-md flex-col items-center gap-3 p-6 text-center text-[14px] leading-relaxed text-ink2">
            {!reading ? "Opening material…" : reading === "error" ? "Polya couldn’t load this item. Try again."
              : reading.state === "restricted" ? "Answer keys stay hidden in Guided and Practice modes."
              : "This item is no longer ready to read. Check your course materials for updates."}
            {reading === "error" ? <button type="button" className="button-secondary" onClick={retry}>Try again</button> : null}
          </div>
        )}
      </div>
    </dialog>
  );
}
