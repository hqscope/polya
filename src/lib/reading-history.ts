import { isRecordId } from "../../supabase/functions/_shared/material-focus.ts";

export interface ReadingMark {
  sourceId: string;
  unitId: string;
  at: number;
}

export type ReadingHistory = {
  positions: ReadingMark[];
  bookmarks: ReadingMark[];
};

export const BOOKMARK_LIMIT = 200;
const POSITION_LIMIT = 50;

export function readingKey(user: string, course: string): string | null {
  return isRecordId(user) && isRecordId(course) ? `polya.reading.v1.${user}.${course}` : null;
}

// Rebuild a strict allowlist rather than writing arbitrary data from a prior
// session back to storage. Only file and passage IDs and a timestamp survive.
function marks(rows: unknown, perFile: boolean): ReadingMark[] {
  const result: ReadingMark[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(rows)) return result;
  for (const row of rows as unknown[]) {
    if (!row || typeof row !== "object" ||
        !("sourceId" in row) || !isRecordId(row.sourceId) ||
        !("unitId" in row) || !isRecordId(row.unitId) ||
        !("at" in row) || typeof row.at !== "number" || !Number.isSafeInteger(row.at) || row.at < 0) continue;
    const identity = perFile ? row.sourceId : row.sourceId + "/" + row.unitId;
    if (seen.has(identity)) continue;
    seen.add(identity);
    result.push({ sourceId: row.sourceId, unitId: row.unitId, at: row.at });
    if (result.length >= (perFile ? POSITION_LIMIT : BOOKMARK_LIMIT)) break;
  }
  return result;
}

export function readHistory(raw: string | null): ReadingHistory {
  if (raw) {
    try {
      const data: unknown = JSON.parse(raw);
      if (data && typeof data === "object") {
        return {
          positions: marks("positions" in data ? data.positions : null, true),
          bookmarks: marks("bookmarks" in data ? data.bookmarks : null, false),
        };
      }
    } catch { /* A damaged local file should never prevent reading. */ }
  }
  return { positions: [], bookmarks: [] };
}

export type ReadingAction =
  | { kind: "read" | "bookmark" | "remove"; sourceId: string; unitId: string }
  | { kind: "removeMissing"; sourceId: string; unitIds: ReadonlySet<string> }
  | { kind: "forget"; sourceId: string };

export function changeHistory(history: ReadingHistory, action: ReadingAction, at: number): ReadingHistory {
  const { sourceId } = action;
  if (!isRecordId(sourceId)) return history;
  if (action.kind === "forget") {
    return { ...history, positions: history.positions.filter((item) => item.sourceId !== sourceId) };
  }
  if (action.kind === "removeMissing") {
    return { ...history, bookmarks: history.bookmarks.filter((item) =>
      item.sourceId !== sourceId || !action.unitIds.has(item.unitId)) };
  }
  const { unitId } = action;
  if (!isRecordId(unitId)) return history;
  const mark = { sourceId, unitId, at };
  if (action.kind === "read") {
    if (history.positions[0]?.sourceId === sourceId && history.positions[0].unitId === unitId) return history;
    const other = history.positions.filter((item) => item.sourceId !== sourceId);
    return { ...history, positions: [mark, ...other].slice(0, POSITION_LIMIT) };
  }
  const remaining = history.bookmarks.filter((item) => item.sourceId !== sourceId || item.unitId !== unitId);
  if (action.kind === "remove") return { ...history, bookmarks: remaining };
  // Never silently evict a bookmark the student explicitly chose to keep.
  if (remaining.length >= BOOKMARK_LIMIT) return history;
  return { ...history, bookmarks: [mark, ...remaining] };
}

// Positions come from the ordered, freshly authorized passages. A search
// result index, extraction ordinal or page number may change on reimport.
export function readingLocation(passages: readonly { unitId: string }[], unitId: string | undefined, size: number) {
  const index = unitId ? passages.findIndex((passage) => passage.unitId === unitId) : -1;
  return { page: index < 0 ? 0 : Math.floor(index / size), missing: Boolean(unitId) && index < 0 };
}
