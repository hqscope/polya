import { isOwnUpload } from "../../supabase/functions/_shared/file-replacement.ts";
import { CHUNK_OVERLAP_CHARS } from "../../supabase/functions/_shared/chunker.ts";
import { isWaiting } from "../../supabase/functions/_shared/backoff.ts";
import { classifySource, INVENTORY_KIND_LABEL, type InventoryKind } from "../../supabase/functions/_shared/study-inventory.ts";
import { sectionOf } from "../../supabase/functions/_shared/source-labels.ts";
import { canReadMaterial } from "../../supabase/functions/_shared/material-access.ts";
import { courseMatches, courseWords } from "./course-search.ts";
import type { ReadingHistory } from "./reading-history.ts";
import { sourceKindBadge } from "./sources.ts";
import type { UnreadAdvice } from "./unread-advice.ts";

export { canReadMaterial } from "../../supabase/functions/_shared/material-access.ts";

export interface Material {
  id: string;
  title: string;
  status: string;
  source_kind: string;
  origin: string;
  module_name: string | null;
  folder_path: string | null;
  content_role: string;
  created_at: string;
  unread?: UnreadAdvice | null;
  /** When Polya will get to a file it's holding off on ("in about 5 hours"). */
  wait?: string | null;
  /** The file this new copy takes the place of, once Polya has read it. */
  replaces?: string | null;
}

/** Which file a new copy of an unread one replaces, or null when Polya can only add another. */
export function replaceTarget(source: Material, files: readonly Material[]): Material | null {
  if (!isOwnUpload(source)) return null;
  // A copy that couldn't be read never took its place, so the next copy goes to the same file.
  return source.replaces ? files.find((file) => file.id === source.replaces) ?? null : source;
}

export function materialGroup(source: Material): string {
  return source.module_name?.trim() || source.folder_path?.trim() || "";
}

export function materialKind(source: Material): string {
  return INVENTORY_KIND_LABEL[classifySource(source)];
}

const NOUN: Record<InventoryKind, string> = {
  lecture: "Lecture", recording: "Recording", practice_exam: "Practice exam", solution: "Answer key", homework: "Homework",
  discussion: "Section", reading: "Reading", syllabus: "Syllabus", formula_sheet: "Formula sheet", other: "File",
};

/** What one attached file is called, such as "Homework". */
export function materialNoun(source: Omit<Material, "created_at">): string {
  return NOUN[classifySource(source)];
}

// A self-check starts from an ordinary reading even when the course permits
// viewing keys. Use the stricter name and folder checks for older imports.
export function canTeachBack(source: Omit<Material, "created_at">): boolean {
  return source.content_role === "material" && canReadMaterial(source, "guided") &&
    !["solution", "homework", "practice_exam", "syllabus"].includes(classifySource(source));
}

export type MaterialStatus = "all" | "ready" | "working" | "attention" | "saved";
export function statusGroup(status: string): MaterialStatus {
  if (status === "ready") return "ready";
  return ["failed", "skipped", "needs_ocr"].includes(status) ? "attention" : "working";
}

/** "in about 5 hours", for a file Polya is holding off on; null for any other. Reads the same in every time zone. */
export function waitTime(source: { status: string; next_attempt_at: string | null }, now: number = Date.now()): string | null {
  if (!isWaiting(source, now)) return null;
  const minutes = (Date.parse(source.next_attempt_at!) - now) / 60_000;
  if (minutes < 55) return `in about ${Math.max(5, Math.round(minutes / 10) * 10)} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "in about an hour" : `in about ${hours} hours`;
}

export interface LibraryFilters {
  query: string;
  group: string;
  kind: string;
  activity: "all" | "opened" | "passages";
  status: MaterialStatus;
  sort: "recent" | "title" | "module";
}

export const defaultFilters: LibraryFilters = {
  query: "", group: "", kind: "", activity: "all", status: "all", sort: "recent",
};

// Keep numbered coursework together. "Week 1" must not match a file
// called "Discussion 1" in Week 4 simply because both words occur.
const numbered = new Set(["week", "lecture", "homework", "assignment", "midterm", "project", "set", "module", "chapter", "discussion"]);

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// A reimport or a stricter study mode can make older local marks unavailable.
// The reader still checks access again before loading any text.
export function readingFiles(sources: Material[], mode: string, history: ReadingHistory) {
  const readable = new Map(sources.filter((item) => canReadMaterial(item, mode)).map((item) => [item.id, item]));
  const opened = new Map(history.positions.filter((mark) => readable.has(mark.sourceId)).map((mark) => [mark.sourceId, mark]));
  const passages = new Map<string, { unitId: string; count: number }>();
  let totalPassages = 0;
  for (const mark of history.bookmarks) {
    if (!readable.has(mark.sourceId)) continue;
    totalPassages++;
    const first = passages.get(mark.sourceId);
    if (first) first.count++;
    else passages.set(mark.sourceId, { unitId: mark.unitId, count: 1 });
  }
  return { readable, opened, passages, totalPassages };
}

export function filterMaterials(
  sources: Material[], filters: LibraryFilters, saved: ReadonlySet<string>, activity?: ReturnType<typeof readingFiles>,
) {
  const counts: Record<MaterialStatus, number> = { all: 0, ready: 0, working: 0, attention: 0, saved: 0 };
  const terms = courseWords(filters.query);
  const pairs = terms.flatMap((term, index) =>
    numbered.has(term) && /^\d+$/.test(terms[index + 1] ?? "") ? [[term, terms[index + 1]]] : []);
  const results = sources.filter((source) => {
    if (filters.activity !== "all" && !activity?.[filters.activity].has(source.id)) return false;
    if (filters.group && materialGroup(source) !== filters.group) return false;
    if (filters.kind || terms.length) {
      const kind = materialKind(source);
      if (filters.kind && kind !== filters.kind) return false;
      const fields = [source.title, source.module_name, source.folder_path, kind, sourceKindBadge(source.source_kind, source.origin)];
      if (!courseMatches(terms, ...fields)) return false;
      if (pairs.length) {
        const tokens = fields.map((field) => courseWords(field ?? ""));
        if (!pairs.every(([term, number]) => tokens.some((words) =>
          words.some((word, index) => word === term && words[index + 1] === number)))) return false;
      }
    }
    // Each count is the number this status would show under the current search.
    const status = statusGroup(source.status);
    const bookmarked = saved.has(source.id);
    counts.all++;
    counts[status]++;
    if (bookmarked) counts.saved++;
    return filters.status === "all" || filters.status === status || (filters.status === "saved" && bookmarked);
  });
  // The server delivers newest first, with the id breaking timestamp ties.
  if (filters.sort !== "recent") {
    results.sort((a, b) => {
      if (filters.sort === "module") {
        const left = materialGroup(a);
        const right = materialGroup(b);
        if (Boolean(left) !== Boolean(right)) return left ? -1 : 1;
        const groupOrder = collator.compare(left, right);
        if (groupOrder) return groupOrder;
      }
      return collator.compare(a.title, b.title);
    });
  }
  return { results, counts };
}

// Only explicit outbound links, never embedded HTML. Display the destination
// host too, since a Canvas module may contain a link to another site.
export function materialLink(raw: string | null, origin: string, canvasCourseId: string): URL | null {
  if (!origin.startsWith("canvas_") && !origin.startsWith("site_") && origin !== "drive_file") return null;
  if (!raw || !/^https:\/\//i.test(raw) || /[\\\p{Cc}\p{Cf}]/u.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (!/^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(url.hostname) || /\.(local|localhost|internal|localdomain)$/i.test(url.hostname)) return null;
    if (origin === "drive_file" && !["drive.google.com", "docs.google.com"].includes(url.hostname)) return null;
    if (origin.startsWith("canvas_")) {
      const course = decodeURIComponent(url.pathname).match(/\/courses\/(\d+)(?:\/|$)/);
      if (course && course[1] !== canvasCourseId) return null;
    }
    const privateParam = /token|signature|password|verifier|api[_-]?key|redirect|return[_-]?to/i;
    for (const key of url.searchParams.keys()) {
      if (privateParam.test(key)) return null;
    }
    if (privateParam.test(decodeURIComponent(url.hash)) && url.hash.includes("=")) return null;
    return url;
  } catch {
    return null;
  }
}

export interface MaterialUnit {
  id: string;
  ordinal: number;
  content: string;
  heading_path: string | null;
  page_start: number | null;
  page_end: number | null;
  t_start_ms: number | null;
  t_end_ms: number | null;
}

export interface Passage {
  unitId: string;
  ordinal: number;
  heading: string;
  location: string;
  range?: { kind: "Page" | "Time"; start: number; end: number | null };
  text: string;
}

type LocationFields = Pick<MaterialUnit, "page_start" | "page_end" | "t_start_ms" | "t_end_ms">;

// Keep the same whole seconds shown to readers, including on subsecond boundaries.
function passageRange(unit: LocationFields): Passage["range"] {
  if (unit.t_start_ms !== null) {
    return {
      kind: "Time", start: Math.floor(unit.t_start_ms / 1000),
      end: unit.t_end_ms === null ? null : Math.floor(unit.t_end_ms / 1000),
    };
  }
  if (unit.page_start !== null) return { kind: "Page", start: unit.page_start, end: unit.page_end };
}

export function time(seconds: number): string {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function rangeLabel(range: Passage["range"]) {
  if (!range) return "";
  const { kind, start, end } = range;
  if (kind === "Time") return time(start) + (end === null ? "" : "–" + time(end));
  return end && end !== start ? `Pages ${start}–${end}` : `Page ${start}`;
}

export function passageLocation(unit: LocationFields) {
  return rangeLabel(passageRange(unit));
}

// The importer repeats 140 characters between adjacent chunks on one page.
// Remove only an exact overlap near that boundary, allowing for trimmed spaces.
function withoutOverlap(left: string, right: string): string {
  for (let overlap = Math.min(CHUNK_OVERLAP_CHARS, left.length, right.length); overlap >= CHUNK_OVERLAP_CHARS - 20; overlap--) {
    if (left.endsWith(right.slice(0, overlap))) return right.slice(overlap);
  }
  return right;
}

export function passageHeading(title: string, heading: string | null): string {
  return sectionOf(title, heading) ?? (heading && heading !== title ? heading : "");
}

export function materialPassages(units: MaterialUnit[], title: string): Passage[] {
  const passages: Passage[] = [];
  for (const unit of units) {
    let text = unit.content.trim();
    if (!text) continue;
    const heading = passageHeading(title, unit.heading_path);
    const range = passageRange(unit);
    const location = rangeLabel(range);
    const prior = passages.at(-1);
    if (prior && unit.t_start_ms === null && prior.location === location && prior.heading === heading) {
      text = withoutOverlap(prior.text, text);
    }
    // Preserve the exact unit id for a passage question, even on long pages.
    if (text.trim()) passages.push({ unitId: unit.id, ordinal: unit.ordinal, heading, location, range, text });
  }
  return passages;
}

// Literal search, including math punctuation. Never turn a query into a pattern.
export function passageSearch(query: string): RegExp | null {
  const words = query.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words[0] ? new RegExp("(" + words.join("\\s+") + ")", "iu") : null;
}

/** A line of a passage around the first searched word, for a list of results. */
export function passageExcerpt(content: string, query: string): string {
  const text = content.replace(/\s+/g, " ").trim();
  const words = query.match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const at = words.map((word) => text.toLowerCase().indexOf(word.toLowerCase())).filter((i) => i >= 0);
  const hit = at.length ? Math.min(...at) : 0;
  if (hit <= 60) return text.slice(0, 220);
  const start = text.indexOf(" ", hit - 50) + 1;
  return `…${text.slice(start > 0 && start <= hit ? start : hit, hit + 170)}`;
}
