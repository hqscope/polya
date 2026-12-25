"use client";

import {
  Bookmark, BookOpen, ChevronLeft, ChevronRight, FileText,
  Headphones, Image as Photo, MoreHorizontal, Search, SlidersHorizontal, X,
} from "lucide-react";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";

import RetryUnread from "@/components/import/RetryUnread";
import InsideFiles, { OtherCourseFiles } from "./InsideFiles";
import ManageUpload from "./ManageUpload";
import MaterialReader from "./MaterialReader";
import SavedPassages from "./SavedPassages";
import UnreadHelp from "./UnreadHelp";
import { useReadingHistory } from "./useReadingHistory";
import { isOwnUpload } from "../../../supabase/functions/_shared/file-replacement.ts";
import { isRecordId } from "../../../supabase/functions/_shared/material-focus.ts";
import {
  defaultFilters, filterMaterials, materialGroup, materialKind, readingFiles, replaceTarget, statusGroup,
  type LibraryFilters, type Material, type MaterialStatus,
} from "@/lib/materials";
import { sourceKindBadge, sourceKindLabel, sourceStatusClass, sourceStatusLabel } from "@/lib/sources";
import { availableMaterialStatus } from "@/lib/course-readiness";
import { storageSubscriber } from "@/lib/storage-events";

const PAGE_SIZE = 8;
/** With this few files, the list is quicker to read than to search. */
const GLANCE = 3;
const FILTERS: [MaterialStatus, string][] = [
  ["all", "All"], ["ready", "Ready"], ["attention", "Needs attention"], ["working", "In progress"], ["saved", "Saved"],
];
const ACTIVITY = { all: "Any activity", opened: "Opened here", passages: "With saved passages" };
const selectStyle = "h-10 w-full min-w-0 rounded-lg border border-line bg-surface px-2 text-[13px] font-medium text-ink";
const buttonStyle = "inline-flex min-h-10 min-w-10 cursor-pointer items-center justify-center gap-1 rounded-lg border border-line bg-surface px-2 text-[13px] font-semibold hover:bg-rail disabled:cursor-default disabled:opacity-40";

const subscribe = storageSubscriber("polya-saved-materials");

// Only ids live on this device. In a private session where storage is disabled
// the student can still use the Saved list until they leave the page.
function useBookmarks(key: string) {
  const [temporary, setTemporary] = useState<Set<string> | null>(null);
  const stored = useSyncExternalStore(subscribe, () => {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }, () => null);
  const saved = useMemo(() => {
    if (temporary) return temporary;
    try {
      const parsed: unknown = JSON.parse(stored ?? "[]");
      if (Array.isArray(parsed)) return new Set(parsed.filter(isRecordId));
    } catch { /* Ignore a damaged local list. */ }
    return new Set<string>();
  }, [stored, temporary]);

  function toggle(id: string) {
    if (!isRecordId(id)) return;
    const next = new Set(saved);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    try {
      window.localStorage.setItem(key, JSON.stringify([...next]));
      window.dispatchEvent(new Event("polya-saved-materials"));
      setTemporary(null);
    } catch { setTemporary(next); }
  }
  return { saved, toggle, temporary: temporary !== null };
}

function sourceDetail(source: Material): string {
  if (source.wait) return `Polya is busy right now and will read this ${source.wait}.`;
  if (source.status === "skipped" && source.origin === "canvas_media") return "No transcript yet.";
  if (source.status === "skipped") return "Polya skipped this file.";
  return "";
}

function options(sources: Material[], label: (source: Material) => string) {
  return [...new Set(sources.map(label).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

interface Props {
  userId: string;
  courseId: string;
  canvasCourseId: string;
  sources: Material[];
  mode: string;
  initialStatus: MaterialStatus;
  /** A file, and the passage in it, that a search in another course opened. */
  initialOpen?: { sourceId: string; unitId?: string };
}

export default function MaterialLibrary({ userId, courseId, canvasCourseId, sources, mode, initialStatus, initialOpen }: Props) {
  const [chosen, setFilters] = useState<LibraryFilters>({ ...defaultFilters, status: initialStatus });
  const filters = useMemo(() => ({
    ...chosen, status: availableMaterialStatus(chosen.status, sources),
  }), [chosen, sources]);
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<{ sourceId: string; unitId?: string } | null>(initialOpen ?? null);
  const [managing, setManaging] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { saved, toggle, temporary } = useBookmarks(`polya.materials.${userId}.${courseId}`);
  const kinds = useMemo(() => options(sources, materialKind), [sources]);
  const groups = useMemo(() => options(sources, materialGroup), [sources]);
  const source = sources.find((item) => item.id === selected?.sourceId && item.status === "ready");
  const reading = useReadingHistory(userId, courseId);
  const files = useMemo(() => readingFiles(sources, mode, reading.history), [sources, mode, reading.history]);
  const { readable, opened, passages: savedFiles, totalPassages } = files;
  const recent = opened.values().next().value;
  const { results, counts } = useMemo(() => filterMaterials(sources, filters, saved, files), [sources, filters, saved, files]);
  // Two letters match almost everything inside a file.
  const inside = filters.query.trim().length >= 3 ? filters.query.trim() : "";
  const allowed = useMemo(() => new Map(filterMaterials(sources, { ...filters, query: "" }, saved, files).results
    .filter((item) => readable.has(item.id)).map((item) => [item.id, item])), [sources, filters, saved, files, readable]);
  const byId = new Map(sources.map((item) => [item.id, item]));
  const replacing = new Set(sources.filter((item) => statusGroup(item.status) === "working").map((item) => item.replaces));
  const retryable = sources.filter((item) => item.unread?.retry).map((item) => item.id);
  const showActivity = opened.size > 0 || savedFiles.size > 0 || filters.activity !== "all";
  const lastPage = Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1);
  const current = Math.min(page, lastPage);
  const start = current * PAGE_SIZE;
  const visible = results.slice(start, start + PAGE_SIZE);

  function update(patch: Partial<LibraryFilters>) {
    setFilters({ ...filters, ...patch });
    setPage(0);
  }

  function go(index: number) {
    setPage(index);
    list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView({ block: "start" });
  }

  function open(button: HTMLButtonElement, sourceId: string, unitId?: string) {
    // Safari leaves focus on the surrounding container after a pointer click.
    // The dialog restores the exact opener on both Escape and Close.
    button.focus({ preventScroll: true });
    setSelected({ sourceId, unitId });
  }

  function close(stale: boolean) {
    if (stale) setRevision((n) => n + 1);
    setSelected(null);
    // Removing the last saved passage can also remove this file from the
    // filtered list. Restore focus if the opener vanished while reading.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) search.current?.focus();
    });
  }

  if (!sources.length) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-rail px-5 py-6 text-center text-[14px] text-ink2">
        <p className="mb-2 font-semibold text-ink">No files yet</p>
        Upload files or add a course website below, then search and open them here.
      </div>
    );
  }

  // A filter that would show every file, or none, isn't a choice.
  const shownFilters = FILTERS.filter(([status]) => status === "all" || filters.status === status ||
    (counts[status] > 0 && (status === "saved" || counts[status] < counts.all)));
  const countFilters = Number(Boolean(filters.group)) + Number(Boolean(filters.kind)) +
    Number(filters.sort !== "recent") + Number(filters.activity !== "all");
  return (
    <section aria-label="Material library" className="flex min-w-0 flex-col gap-3">
      {recent && !filters.query && !countFilters && filters.status === "all" ? (
        <div className="flex items-center gap-1 rounded-xl bg-accent-soft pr-1.5">
          <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl py-3 pl-4 text-left text-accent-ink"
            onClick={(event) => open(event.currentTarget, recent.sourceId, recent.unitId)}>
            <BookOpen size={19} aria-hidden className="shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[12px] font-semibold">Continue reading</span>
              <span className="truncate text-[14px] font-semibold text-ink">{readable.get(recent.sourceId)?.title}</span>
            </span>
            <ChevronRight size={16} aria-hidden className="shrink-0" />
          </button>
          <button type="button" aria-label="Forget reading position" title="Forget reading position"
            className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-surface"
            onClick={() => reading.update({ kind: "forget", sourceId: recent.sourceId })}>
            <X size={16} aria-hidden />
          </button>
        </div>
      ) : null}
      {totalPassages > 0 ? (
        <SavedPassages key={mode} revision={revision} userId={userId} courseId={courseId} open={open}
          bookmarks={reading.history.bookmarks.filter((mark) => readable.has(mark.sourceId))}>
          <ul className="max-h-60 overflow-auto">
            {[...savedFiles].map(([id, { unitId, count }]) => (
              <li key={id} className="border-t border-line-soft">
                <button type="button" className="flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 px-3 text-left text-[13px] hover:bg-rail"
                  onClick={(event) => open(event.currentTarget, id, unitId)}>
                  <span className="min-w-0 flex-1 truncate font-semibold">{readable.get(id)?.title}</span>
                  <span className="text-[12px] text-ink2">{count} saved</span>
                  <ChevronRight size={15} aria-hidden className="shrink-0 text-ink2" />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-line-soft px-3 py-2 text-[12px] text-ink2">
            <p className="flex-1 basis-64">Open a file at its last saved passage or choose All passages to find a specific one.</p>
            <button type="button" className="min-h-10 cursor-pointer font-semibold text-accent-ink"
              onClick={(event) => {
                update({ ...defaultFilters, activity: "passages" });
                event.currentTarget.closest("details")?.removeAttribute("open");
                search.current?.focus();
              }}>Search these files</button>
          </div>
        </SavedPassages>
      ) : null}
      {reading.temporary ? (
        <p role="status" className="text-[12px] text-ink2">Storage is off. Your place and saved passages last until you leave this page.</p>
      ) : null}
      {sources.length > GLANCE ? <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-surface px-3 shadow-card focus-within:border-accent">
          <Search size={16} aria-hidden="true" className="shrink-0 text-ink2" />
          <input
            ref={search}
            type="search"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            value={filters.query}
            maxLength={120}
            placeholder="Search files and what’s in them"
            aria-label="Search files and what’s in them"
            aria-describedby="material-search-tip"
            onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest" })}
            onChange={(event) => update({ query: event.target.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              if (event.key === "Escape" && filters.query) {
                event.preventDefault();
                update({ query: "" });
              } else if (event.key === "Enter" && !event.repeat) {
                event.preventDefault();
                const row = list.current?.querySelector("li[data-material]");
                if (row instanceof HTMLElement) (row.querySelector<HTMLButtonElement>("button:first-child:enabled") ?? row).focus();
              }
            }}
            className="h-11 min-w-0 flex-1 scroll-mt-6 bg-transparent text-[16px] outline-none sm:text-[14px]"
          />
          <span id="material-search-tip" className="sr-only">Enter moves to the first result. Escape clears your search.</span>
        </label>
        <button
          type="button"
          className={`${buttonStyle} h-[46px] shrink-0 gap-2 sm:px-3 ${expanded ? "border-accent text-accent-ink" : ""}`}
          aria-expanded={expanded}
          aria-controls="material-filters"
          aria-label="Filter and sort"
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span className="hidden sm:inline">Filters</span>
          {countFilters ? <span className="text-accent-ink">{countFilters}</span> : null}
        </button>
      </div> : null}
      <div id="material-filters" hidden={!expanded}>
        <div className={`grid gap-3 rounded-xl border border-line-soft bg-rail p-3 ${showActivity ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
          <label className="flex min-w-0 flex-col gap-1.5 text-[12px] font-semibold text-ink2">
            Category
            <select aria-label="Category" className={selectStyle} value={filters.kind} onChange={(event) => update({ kind: event.target.value })}>
              <option value="">All categories</option>
              {kinds.map((kind) => <option key={kind}>{kind}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-[12px] font-semibold text-ink2">
            Module
            <select aria-label="Module" className={selectStyle} value={filters.group} disabled={!groups.length} onChange={(event) => update({ group: event.target.value })}>
              <option value="">All modules</option>
              {groups.map((group) => <option key={group}>{group}</option>)}
            </select>
          </label>
          {showActivity && (
            <label className="flex min-w-0 flex-col gap-1.5 text-[12px] font-semibold text-ink2">
              Reading on this device
              <select aria-label="Reading on this device" className={selectStyle} value={filters.activity}
                onChange={(event) => {
                  const activity = event.target.value;
                  if (activity === "all" || activity === "opened" || activity === "passages") update({ activity });
                }}>
                <option value="all">{ACTIVITY.all}</option>
                <option value="opened">{ACTIVITY.opened}</option>
                <option value="passages">{ACTIVITY.passages}</option>
              </select>
            </label>
          )}
          <label className="flex min-w-0 flex-col gap-1.5 text-[12px] font-semibold text-ink2">
            Sort by
            <select aria-label="Sort by" className={selectStyle} value={filters.sort} onChange={(event) => update({ sort: event.target.value as LibraryFilters["sort"] })}>
              <option value="recent">Newest first</option>
              <option value="title">Title A–Z</option>
              <option value="module">Module</option>
            </select>
          </label>
        </div>
      </div>

      {!expanded && filters.activity !== "all" ? (
        <button type="button" className={`${buttonStyle} self-start text-accent-ink`}
          aria-label={`Remove “${ACTIVITY[filters.activity]}” filter`} onClick={() => {
            update({ activity: "all" });
            search.current?.focus();
          }}>
          {ACTIVITY[filters.activity]} <X size={14} aria-hidden />
        </button>
      ) : null}
      {shownFilters.length > 1 ? <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
        {shownFilters.map(([status, label]) => (
            <button
              key={status}
              type="button"
              aria-pressed={filters.status === status}
              onClick={() => update({ status })}
              className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-semibold text-ink2 hover:bg-rail aria-pressed:bg-accent-soft aria-pressed:text-accent-ink"
            >
              {status === "saved" ? <Bookmark size={13} aria-hidden="true" /> : null}
              {label} <span className="text-[11px] tabular-nums">{counts[status]}</span>
            </button>
        ))}
      </div> : null}
      {retryable.length > 1 && (filters.status === "all" || filters.status === "attention") ? (
        <RetryUnread courseId={courseId} sourceIds={retryable} />
      ) : null}
      {filters.status === "saved" || temporary ? (
        <p className="text-[12px] text-ink2">{temporary ? "Storage is off. Saved files last until you leave this page." : "Saved on this device."}</p>
      ) : null}
      {filters.activity === "passages" && results.length > 0 ? (
        <p className="text-[12px] text-ink2">Each file opens at the last passage you saved.</p>
      ) : null}

      <div ref={list} tabIndex={-1} className="scroll-mt-4 outline-none">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink2">
          {/* The page heading already counts the whole library. */}
          <span role="status" className="tabular-nums">
            {results.length > PAGE_SIZE ? `${start + 1}–${start + visible.length} of ` : ""}
            {results.length > PAGE_SIZE || results.length < sources.length ? `${results.length} file${results.length === 1 ? "" : "s"}` : null}
          </span>
          {filters.query || filters.status !== "all" || countFilters ? (
            <button type="button" className="cursor-pointer font-semibold text-accent-ink" onClick={() => {
              update(defaultFilters);
              search.current?.focus();
            }}>Reset filters</button>
          ) : null}
        </div>
        <ul className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          {visible.map((item) => {
            const ready = item.status === "ready";
            const statusColor = statusGroup(item.status) === "working" ? "text-ink2" : sourceStatusClass(item.status);
            const original = byId.get(item.replaces ?? "");
            const detail = replacing.has(item.id) ? "Polya is reading a new copy. This one stays until that’s done."
              : original && replacing.has(item.replaces) ? `Takes the place of “${original.title}” once Polya has read it.` : sourceDetail(item);
            const badge = sourceKindBadge(item.source_kind, item.origin);
            const manageable = ready && isOwnUpload(item) && !replacing.has(item.id);
            const Icon = badge === "photo" ? Photo : badge !== "document" && item.source_kind.startsWith("transcript") ? Headphones : FileText;
            return (
              <li key={item.id} data-material="" tabIndex={-1}
                className="flex min-w-0 flex-wrap items-center gap-1 border-b border-line-soft pr-1.5 outline-offset-[-2px] last:border-0 hover:bg-rail focus-visible:outline-accent">
                <button
                  type="button"
                  disabled={!ready}
                  onClick={(event) => open(event.currentTarget, item.id,
                    filters.activity === "passages" ? savedFiles.get(item.id)?.unitId : opened.get(item.id)?.unitId)}
                  className="group flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pl-3 text-left disabled:cursor-default sm:pl-4"
                >
                  <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-bg text-ink2 group-enabled:group-hover:bg-accent-soft sm:flex">
                    <Icon size={17} aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="line-clamp-2 text-[14px] leading-snug font-semibold [overflow-wrap:anywhere] group-enabled:group-hover:text-accent-ink">{item.title}</span>
                    <span className="flex min-w-0 items-center gap-2 text-[12px] text-ink2">
                      {ready ? null : <span className={`shrink-0 font-medium ${statusColor}`}>{item.wait ? "Waiting" : sourceStatusLabel(item.status)}</span>}
                      <span className="truncate">{[sourceKindLabel(item.source_kind, item.origin), materialGroup(item)].filter(Boolean).join(" · ")}</span>
                      {manageable && saved.has(item.id) ? <Bookmark size={12} fill="currentColor" className="shrink-0 text-accent-ink" aria-label="Saved" /> : null}
                    </span>
                    {detail ? <span className="text-[12px] text-ink2">{detail}</span> : null}
                  </span>
                  {ready ? <ChevronRight size={15} className="shrink-0 text-ink3" aria-hidden="true" /> : null}
                </button>
                {manageable ? (
                  <button type="button" aria-label={`Options for ${item.title}`} title="Save, replace or remove"
                    aria-expanded={managing === item.id} onClick={() => setManaging(managing === item.id ? null : item.id)}
                    className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-accent-soft hover:text-accent-ink aria-expanded:text-accent-ink">
                    <MoreHorizontal size={17} aria-hidden="true" />
                  </button>
                ) : <button
                  type="button"
                  aria-label={`Save ${item.title}`}
                  aria-pressed={saved.has(item.id)}
                  title={saved.has(item.id) ? "Remove from saved" : "Save on this device"}
                  onClick={() => toggle(item.id)}
                  className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-accent-soft hover:text-accent-ink aria-pressed:text-accent-ink"
                >
                  <Bookmark size={16} fill={saved.has(item.id) ? "currentColor" : "none"} aria-hidden="true" />
                </button>}
                {manageable && managing === item.id ? (
                  <div className="basis-full">
                    <ManageUpload courseId={courseId} sourceId={item.id} title={item.title} saved={saved.has(item.id)} onSave={() => toggle(item.id)}
                      onDone={() => { setManaging(null); list.current?.focus({ preventScroll: true }); }}
                      onClose={() => {
                        setManaging(null);
                        list.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
                      }} />
                  </div>
                ) : null}
                {item.unread && !replacing.has(item.id) ? (
                  <div className="-mt-1 basis-full">
                    <UnreadHelp courseId={courseId} sourceId={item.id} title={item.title} advice={item.unread}
                      replaceable={replaceTarget(item, sources)} original={original && { title: original.title, ready: original.status === "ready" }}
                      onDone={() => list.current?.focus({ preventScroll: true })} />
                  </div>
                ) : null}
              </li>
            );
          })}
          {!visible.length ? (
            <li className={`px-5 text-center text-[14px] text-ink2 ${inside ? "py-3" : "py-8"}`}>
              {filters.status === "saved" && !filters.query && !filters.kind && !filters.group && filters.activity === "all"
                ? "Save a file to find it here."
                : inside ? "No file names match." : "No files match. Try another search or reset your filters."}
            </li>
          ) : null}
        </ul>
        {lastPage > 0 ? (
          <nav aria-label="Library pages" className="mt-3 flex items-center justify-between gap-1">
            <button type="button" aria-label="Previous page" className={buttonStyle} disabled={current === 0} onClick={() => go(current - 1)}>
              <ChevronLeft size={15} aria-hidden="true" /><span className="hidden sm:inline">Previous</span>
            </button>
            <span className="text-[12px] text-ink2 tabular-nums">Page {current + 1} of {lastPage + 1}</span>
            <button type="button" aria-label="Next page" className={buttonStyle} disabled={current === lastPage} onClick={() => go(current + 1)}>
              <span className="hidden sm:inline">Next</span><ChevronRight size={15} aria-hidden="true" />
            </button>
          </nav>
        ) : null}
        {inside && allowed.size ? <InsideFiles courseId={courseId} query={inside} allowed={allowed} open={open} /> : null}
        {inside && filters.status === "all" && !filters.group && !filters.kind && filters.activity === "all"
          ? <OtherCourseFiles courseId={courseId} query={inside} /> : null}
      </div>
      {source ? (
        <MaterialReader key={source.id} source={source} userId={userId} courseId={courseId} canvasCourseId={canvasCourseId}
          initialUnit={selected?.unitId} readingHistory={reading} onClose={close} />
      ) : null}
    </section>
  );
}
