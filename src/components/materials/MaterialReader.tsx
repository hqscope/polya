"use client";

import { Bookmark, ChevronLeft, ChevronRight, ExternalLink, MessageCircle, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { openMaterial, type Reading } from "@/lib/material-data";
import { materialGroup, passageSearch, type Material, type Passage } from "@/lib/materials";
import { BOOKMARK_LIMIT, readingLocation } from "@/lib/reading-history";
import type { useReadingHistory } from "./useReadingHistory";

const PAGE_SIZE = 8;
const iconButton = "inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-bg hover:text-ink disabled:cursor-default disabled:opacity-35";

function highlighted(text: string, pattern: RegExp | null) {
  if (!pattern) return text;
  return text.split(pattern).map((part, index) => index % 2
    ? <mark key={index} className="rounded-sm bg-amber-soft font-semibold text-ink">{part}</mark>
    : part);
}

interface Place {
  readingHistory: ReturnType<typeof useReadingHistory>;
  initialUnit?: string;
}

type ReaderProps = Place & { passages: Passage[]; askPath: string; sourceId: string };
type Navigation = { page: number; target?: string; focus?: boolean };

function ReaderText({ passages, askPath, sourceId, initialUnit, readingHistory }: ReaderProps) {
  const [query, setQuery] = useState("");
  const [navigation, setNavigation] = useState<Navigation>(() => ({
    page: readingLocation(passages, initialUnit, PAGE_SIZE).page,
    target: initialUnit ?? passages[0]?.unitId,
    focus: Boolean(initialUnit),
  }));
  const { page, target } = navigation;
  const body = useRef<HTMLDivElement>(null);
  const position = useRef(initialUnit ?? passages[0]?.unitId);
  const lastScroll = useRef(0);
  const { history, update, temporary } = readingHistory;
  const saved = useMemo(() => new Set(history.bookmarks.filter((mark) => mark.sourceId === sourceId)
    .map((mark) => mark.unitId)), [history.bookmarks, sourceId]);
  const marked = useMemo(() => passages.filter((p) => saved.has(p.unitId)), [passages, saved]);
  const unavailable = new Set(saved);
  for (const passage of marked) unavailable.delete(passage.unitId);
  const missing = Boolean(target) && readingLocation(passages, target, PAGE_SIZE).missing;
  const full = history.bookmarks.length >= BOOKMARK_LIMIT;
  const pattern = useMemo(() => passageSearch(query), [query]);
  const results = useMemo(() => pattern
    ? passages.filter((p) => pattern.test(p.text) || pattern.test(p.heading) || pattern.test(p.location))
    : passages, [passages, pattern]);
  const start = page * PAGE_SIZE;
  const visible = results.slice(start, start + PAGE_SIZE);
  const remember = useCallback((unitId: string) => {
    position.current = unitId;
    update({ kind: "read", sourceId, unitId });
  }, [update, sourceId]);

  // Move only inside this document. A stale or forged local ID can't select a
  // different file, fetch text or build a link. Resolve it after the fresh read.
  useLayoutEffect(() => {
    const region = body.current;
    if (!region) return;
    const entry = Array.from(region.querySelectorAll("article")).find((node) => node.dataset.unit === navigation.target);
    const top = entry ? entry.getBoundingClientRect().top - region.getBoundingClientRect().top + region.scrollTop : 0;
    region.scrollTop = top;
    lastScroll.current = region.scrollTop;
    if (entry && navigation.target) {
      if (navigation.focus) entry.focus({ preventScroll: true });
      remember(navigation.target);
    }
  }, [navigation, remember]);

  function trackScroll() {
    const region = body.current;
    if (!region || pattern || region.scrollTop === lastScroll.current) return;
    lastScroll.current = region.scrollTop;
    const articles = Array.from(region.querySelectorAll("article"));
    const line = region.getBoundingClientRect().top + region.clientHeight / 4;
    const node = region.scrollHeight - region.clientHeight - region.scrollTop < 1
      ? articles.at(-1)
      : articles.find((article) => article.getBoundingClientRect().bottom > line);
    if (node?.dataset.unit && node.dataset.unit !== position.current) remember(node.dataset.unit);
  }

  function jump(unitId?: string, focus = true) {
    setQuery("");
    setNavigation({ page: readingLocation(passages, unitId, PAGE_SIZE).page, target: unitId, focus });
  }

  function go(page: number) {
    setNavigation({ page, target: pattern ? undefined : passages[page * PAGE_SIZE]?.unitId });
  }

  function search(text: string) {
    if (!text) return jump(position.current, false);
    setQuery(text);
    setNavigation({ page: 0 });
  }

  if (!passages.length) {
    return <p className="m-5 flex-1 text-[14px] text-ink2">There’s no readable text in this item.</p>;
  }

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line-soft px-4 py-2 sm:px-6">
        <label className="flex min-w-[140px] flex-1 items-center gap-2 rounded-lg border border-line bg-rail px-3 focus-within:border-accent">
          <Search size={15} aria-hidden="true" className="shrink-0 text-ink2" />
          <input
            type="search"
            value={query}
            maxLength={120}
            placeholder="Find text"
            aria-label="Find in material"
            onChange={(event) => search(event.target.value)}
            className="h-10 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
          />
        </label>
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
            <button type="button" className="ml-auto min-h-9 cursor-pointer font-semibold text-accent-ink" onClick={() => jump(missing ? passages[0].unitId : position.current)}>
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
      <div ref={body} role="region" aria-label="Material text" tabIndex={0} onScroll={trackScroll}
        className="min-h-0 flex-1 overflow-auto overscroll-contain px-5 pb-5 sm:px-8">
        {visible.map((passage) => (
          <article key={passage.unitId} data-unit={passage.unitId} tabIndex={-1} aria-label={`Passage ${passage.ordinal + 1}`}
            className="border-b border-line-soft py-5 [overflow-wrap:anywhere] last:border-0 focus-visible:rounded-lg focus-visible:outline-accent">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2">
              <h3 className={`min-w-0 text-[12px] font-semibold tracking-normal ${target === passage.unitId ? "rounded-md bg-accent-soft px-2 py-1 text-accent-ink" : "text-ink2"}`}>
                {highlighted([passage.location, passage.heading].filter(Boolean).join(" · ") || `Passage ${passage.ordinal + 1}`, pattern)}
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
            <p className="m-0 text-[15px] leading-[1.75] whitespace-pre-wrap" dir="auto">
              {highlighted(passage.text, pattern)}
            </p>
          </article>
        ))}
        {!results.length ? (
          <div className="flex flex-col items-center gap-3 py-12 text-[14px] text-ink2">
            <p>No passages match that search.</p>
            <button type="button" className="button-secondary" onClick={() => jump(position.current)}>Clear search</button>
          </div>
        ) : null}
      </div>
    </>
  );
}

interface Props extends Place {
  userId: string;
  courseId: string;
  canvasCourseId: string;
  source: Material;
  onClose: () => void;
}

export default function MaterialReader({ userId, courseId, canvasCourseId, source, onClose, readingHistory, initialUnit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reading, setReading] = useState<Reading | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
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

  return (
    <dialog
      ref={dialog}
      aria-labelledby="material-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto h-dvh max-h-none w-full max-w-none overflow-hidden bg-surface p-0 text-ink backdrop:bg-ink/30 sm:h-[min(85dvh,800px)] sm:w-[min(720px,92vw)] sm:rounded-2xl sm:shadow-2xl"
    >
      <div className="flex h-full min-h-0 flex-col motion-safe:animate-fade-up">
        <header className="flex shrink-0 items-center gap-3 border-b border-line-soft px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            {materialGroup(source) ? (
              <span className="block truncate text-[12px] text-ink2">{materialGroup(source)}</span>
            ) : null}
            <h2 id="material-title" className="line-clamp-2 text-[17px] leading-snug [overflow-wrap:anywhere]">{source.title}</h2>
          </div>
          <button type="button" className={iconButton} aria-label="Close material" onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        {reading && reading !== "error" && reading.state === "ready" ? (
          <>
            <ReaderText passages={reading.passages} askPath={askPath} sourceId={sourceId} readingHistory={readingHistory} initialUnit={initialUnit} />
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-rail px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6">
              {reading.original ? (
                <a
                  href={reading.original.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex min-h-10 min-w-0 items-center gap-1.5 break-all text-[13px] font-semibold"
                >
                  <span className="truncate">{reading.original.label}</span>
                  <ExternalLink size={14} aria-hidden="true" className="shrink-0" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : null}
              {reading.passages.length ? (
                <Link prefetch={false} className="button-primary ml-auto shrink-0" href={askPath}>
                  <MessageCircle size={15} aria-hidden="true" /> Ask about file
                </Link>
              ) : null}
            </footer>
          </>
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
