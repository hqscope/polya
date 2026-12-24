import { TUTOR_MESSAGE_MAX_CHARS } from "../../supabase/functions/_shared/tutor-limits.ts";
import { isRecordId, type MaterialFocus } from "../../supabase/functions/_shared/material-focus.ts";

// A bounded, tab-local list. Only the editable question goes in storage.
// No attachments, board notes, tutor replies, source titles or check answers.
export const DRAFT_STORAGE = "polya.question-drafts.v1";
export const DRAFT_MAX_AGE = 60 * 60 * 1000;
const DRAFT_LIMIT = 12;
type TabStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Entry = { key: string; text: string; at: number };

export function draftKey(course: string, thread?: string, material?: MaterialFocus, practice?: string) {
  return JSON.stringify([course, thread, material?.source_id, material?.unit_id, thread ? undefined : practice]);
}

function browserStore(): TabStore | null {
  try {
    return window.sessionStorage;
  } catch {
    // Server rendering, private browsing or a browser blocking storage.
    return null;
  }
}

function canSave(text: string) {
  if (!text.trim() || text.length > TUTOR_MESSAGE_MAX_CHARS) return false;
  // Skip obvious credentials accidentally pasted into the composer.
  return !/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|api[_ -]?key|access[_ -]?token)\s*[:=]\s*\S|\bBearer\s+\S{12,})/i.test(text);
}

function records(store: TabStore | null, owner: string, now: number): Entry[] {
  try {
    const raw = store?.getItem(DRAFT_STORAGE);
    if (!raw) return [];
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object" || !("owner" in data) || data.owner !== owner ||
        !("entries" in data) || !Array.isArray(data.entries)) return [];
    const items: Entry[] = [];
    for (const row of data.entries.slice(0, DRAFT_LIMIT) as unknown[]) {
      if (!row || typeof row !== "object" || !("key" in row) || typeof row.key !== "string" ||
          !("text" in row) || typeof row.text !== "string" || !canSave(row.text) ||
          !("at" in row) || typeof row.at !== "number" || !Number.isSafeInteger(row.at) ||
          row.at > now || now - row.at >= DRAFT_MAX_AGE) continue;
      items.push({ key: row.key, text: row.text, at: row.at });
    }
    return items;
  } catch {
    return [];
  }
}

export function readDraft(owner: string, key: string, store = browserStore(), now = Date.now()): string | null {
  return records(store, owner, now).find((item) => item.key === key)?.text ?? null;
}

export type CourseDraft = Entry & { label: string; href: string };

function draftParts(ids: unknown): ids is (string | null)[] {
  return Array.isArray(ids) && ids.length === 5 && ids.every((id: unknown) => id === null || isRecordId(id));
}

/** Rebuild a course URL from known IDs. A tab may hold unrelated courses,
 * malformed keys, or a target that is no longer available on the server. */
export function courseDrafts(owner: string, course: string, store = browserStore(), now = Date.now()): CourseDraft[] {
  if (!isRecordId(owner) || !isRecordId(course)) return [];
  const drafts: CourseDraft[] = [];
  const seen = new Set<string>();
  for (const entry of records(store, owner, now)) {
    if (seen.has(entry.key) || entry.key.length > 200) continue;
    let ids: unknown;
    try { ids = JSON.parse(entry.key); } catch { continue; }
    if (!draftParts(ids) || ids[0] !== course || JSON.stringify(ids) !== entry.key) continue;
    const [, thread, source, unit, practice] = ids;
    if ((unit && !source) || (practice && (thread || source))) continue;
    seen.add(entry.key);
    const query = new URLSearchParams();
    if (thread) query.set("c", thread);
    if (source) query.set("source", source);
    if (unit) query.set("unit", unit);
    if (practice) query.set("practice", practice);
    const label = practice ? "Practice" : unit ? "Passage" : source ? "Reading" : "New question";
    drafts.push({
      ...entry,
      label: thread ? (source ? `Follow-up · ${label}` : "Follow-up") : label,
      href: `/app/courses/${course}${query.size ? `?${query}` : ""}`,
    });
  }
  return drafts;
}

export function saveDraft(owner: string, key: string, text: string, store = browserStore(), now = Date.now()): boolean {
  if (!store) return false;
  const entries = records(store, owner, now).filter((row) => row.key !== key);
  const remember = canSave(text);
  if (remember) entries.unshift({ key, text, at: now });
  try {
    if (entries.length) store.setItem(DRAFT_STORAGE, JSON.stringify({ owner, entries: entries.slice(0, DRAFT_LIMIT) }));
    else store.removeItem(DRAFT_STORAGE);
    return remember;
  } catch {
    // Never interrupt typing. Clear an older copy rather than restoring stale text.
    clearDrafts(store);
    return false;
  }
}

export function clearDrafts(store = browserStore()) {
  try {
    store?.removeItem(DRAFT_STORAGE);
  } catch {
    // Storage being unavailable must never interfere with sign-out.
  }
}

/** Preserve a valid reading selection, omit the old practice seed.
 * Only a complete, saved answer may move the tab into a new thread. */
export function threadLocation(course: string, thread: string, material?: MaterialFocus) {
  const query = new URLSearchParams({ c: thread });
  if (material) {
    query.set("source", material.source_id);
    if (material.unit_id) query.set("unit", material.unit_id);
  }
  return `/app/courses/${course}?${query}`;
}
