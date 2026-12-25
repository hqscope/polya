import { TUTOR_MESSAGE_MAX_CHARS } from "../../supabase/functions/_shared/tutor-limits.ts";
import { isRecordId, type MaterialFocus } from "../../supabase/functions/_shared/material-focus.ts";
import { appendParagraph } from "./material-prompt.ts";

// A bounded, tab-local list. Only the editable question goes in storage.
// No attachments, board notes, tutor replies, source titles or check answers.
export const DRAFT_STORAGE = "polya.question-drafts.v1";
export const DRAFT_MAX_AGE = 60 * 60 * 1000;
const DRAFT_LIMIT = 12;
type TabStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Entry = { key: string; text: string; at: number };
// When even a shorter write fails, hide just the obsolete version for the
// lifetime of this page. Do not keep a second copy of the student's text.
const obsolete = new WeakMap<TabStore, Set<string>>();
const version = (owner: string, key: string, at: number) => JSON.stringify([owner, key, at]);

export function draftKey(course: string, thread?: string, material?: MaterialFocus, practice?: string) {
  return JSON.stringify([course, thread, material?.source_id, material?.unit_id, thread ? undefined : practice]);
}

/** The box in an exam's coach. History > Drafts and the course list only open course questions, so they skip it. */
export const examDraftKey = (exam: string) => JSON.stringify(["exam", exam]);

function browserStore(): TabStore | null {
  try {
    return window.sessionStorage;
  } catch {
    // Server rendering, private browsing or a browser blocking storage.
    return null;
  }
}

export function draftRestriction(text: string): "sensitive" | "too_long" | null {
  if (/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|api[_ -]?key|access[_ -]?token)\s*[:=]\s*\S|\bBearer\s+\S{12,})/i.test(text)) return "sensitive";
  if (text.length > TUTOR_MESSAGE_MAX_CHARS) return "too_long";
  return null;
}

function canSave(text: string) {
  return !!text.trim() && !draftRestriction(text);
}

function loadRecords(store: TabStore, owner: string, now: number,
  options: { retry?: boolean; edit?: string } = {}): Entry[] | null {
  let raw: string | null;
  // A failed read is different from an empty tab. Never overwrite a list
  // we could not read.
  try { raw = store.getItem(DRAFT_STORAGE); } catch { return null; }
  try {
    if (!raw) return [];
    const data: unknown = JSON.parse(raw);
    if (options.retry && data && typeof data === "object" && "owner" in data && data.owner !== owner) return null;
    if (!data || typeof data !== "object" || !("owner" in data) || data.owner !== owner ||
        !("entries" in data) || !Array.isArray(data.entries)) return [];
    const items: Entry[] = [];
    for (const row of data.entries.slice(0, DRAFT_LIMIT) as unknown[]) {
      if (!row || typeof row !== "object" || !("key" in row) || typeof row.key !== "string" ||
          !("text" in row) || typeof row.text !== "string" || !canSave(row.text) ||
          !("at" in row) || typeof row.at !== "number" || !Number.isSafeInteger(row.at) ||
          row.at > now || now - row.at >= DRAFT_MAX_AGE) continue;
      // An edit (including clearing the field) can now remove a previously
      // blocked version. Reads and retries never present it as current.
      if (options.edit === row.key || !obsolete.get(store)?.has(version(owner, row.key, row.at))) {
        items.push({ key: row.key, text: row.text, at: row.at });
      }
    }
    return items;
  } catch {
    return [];
  }
}

function records(store: TabStore | null, owner: string, now: number) {
  return store ? loadRecords(store, owner, now) ?? [] : [];
}

export function readDraft(owner: string, key: string, store = browserStore(), now = Date.now()): string | null {
  return records(store, owner, now).find((item) => item.key === key)?.text ?? null;
}

export type ReadingDraftChoice = {
  source: string;
  course: string;
  reading: string;
  action: "resume" | "append";
};

export type ReadingDraftResult =
  | { kind: "open"; key: string; text: string }
  | { kind: "choose"; source: string; course: string; reading: string; addition: "duplicate" | "too_long" | "append" }
  | { kind: "changed" | "unsaved" };

/** Detach only the current reading. A conflicting course draft is never
 * replaced until both exact texts are checked again on the student's click. */
export function leaveReadingDraft(
  owner: string, source: string | null, text: string, choice?: ReadingDraftChoice,
  store = browserStore(), now = Date.now(),
): ReadingDraftResult {
  if (!source) return { kind: "changed" };
  let ids: unknown;
  try { ids = JSON.parse(source); } catch { return { kind: "changed" }; }
  if (!draftParts(ids) || !ids[0] || !ids[2] || ids[4]) return { kind: "changed" };
  const key = draftKey(ids[0], ids[1] ?? undefined);
  const entries = records(store, owner, now);
  const course = entries.find((item) => item.key === key);
  const reading = entries.find((item) => item.key === source);
  if ((reading && reading.text !== text) || (choice && (choice.source !== source ||
      choice.course !== course?.text || choice.reading !== reading?.text))) return { kind: "changed" };
  if (!text.trim() || course?.text === text) return { kind: "open", key, text: course?.text ?? "" };

  // With no storage, keep the editable text in memory. Never switch away
  // from unsaved work to load another question.
  if (!reading || !store) return course ? { kind: "unsaved" } : { kind: "open", key, text };
  if (course) {
    const next = appendParagraph(course.text, text);
    if (!choice) return { kind: "choose", source, course: course.text, reading: text, addition: next.action };
    if (choice.action === "resume") return { kind: "open", key, text: course.text };
    if (next.action !== "append" || !canSave(next.text)) return { kind: "unsaved" };
    text = next.text;
  }
  // Move the reading if the course draft was empty. Otherwise update just
  // the course and keep the reading available through History > Drafts.
  // One storage write avoids a delete-first gap and preserves both on quota errors.
  const replace = course ?? reading;
  const updated = [{ key, text, at: now }, ...entries.filter((item) => item.key !== replace.key)];
  return writeRecords(store, owner, updated) ? { kind: "open", key, text } : { kind: "unsaved" };
}

export type CourseDraft = Entry & { label: string; href: string };
export type DraftShortcut = Pick<CourseDraft, "at" | "label" | "href"> & { courseId: string };

function draftParts(ids: unknown): ids is (string | null)[] {
  return Array.isArray(ids) && ids.length === 5 && ids.every((id: unknown) => id === null || isRecordId(id));
}

/** Rebuild a course URL from known IDs. A tab may hold unrelated courses,
 * malformed keys, or a target that is no longer available on the server. */
function draftTargets(owner: string, courses: Set<string>, store: TabStore | null, now: number) {
  const drafts: { entry: Entry; target: DraftShortcut }[] = [];
  if (!isRecordId(owner) || !courses.size) return drafts;
  const seen = new Set<string>();
  for (const entry of records(store, owner, now)) {
    if (seen.has(entry.key) || entry.key.length > 200) continue;
    let ids: unknown;
    try { ids = JSON.parse(entry.key); } catch { continue; }
    if (!draftParts(ids) || JSON.stringify(ids) !== entry.key) continue;
    const [course, thread, source, unit, practice] = ids;
    if (!course || !courses.has(course)) continue;
    if ((unit && !source) || (practice && (thread || source))) continue;
    seen.add(entry.key);
    const query = new URLSearchParams();
    if (thread) query.set("c", thread);
    if (source) query.set("source", source);
    if (unit) query.set("unit", unit);
    if (practice) query.set("practice", practice);
    const label = practice ? "Practice" : unit ? "Passage" : source ? "Reading" : "New question";
    drafts.push({ entry, target: {
      courseId: course,
      at: entry.at,
      label: thread ? (source ? `Follow-up · ${label}` : "Follow-up") : label,
      href: `/app/courses/${course}${query.size ? `?${query}` : ""}`,
    } });
  }
  return drafts;
}

export function courseDrafts(owner: string, course: string, store = browserStore(), now = Date.now()): CourseDraft[] {
  if (!isRecordId(course)) return [];
  return draftTargets(owner, new Set([course]), store, now)
    .map(({ entry, target }) => ({ ...entry, label: target.label, href: target.href }));
}

/** Only the destination crosses into the course list. Never show draft text
 * outside the course, or surface another course during a Canvas handoff. */
export function latestDraftShortcut(
  owner: string, courses: readonly { id: string }[], store = browserStore(), now = Date.now(),
): DraftShortcut | null {
  const visible = new Set(courses.map((course) => course.id));
  let latest: DraftShortcut | null = null;
  for (const { target } of draftTargets(owner, visible, store, now)) {
    if (!latest || target.at > latest.at) latest = target;
  }
  return latest;
}

function writeRecords(store: TabStore, owner: string, entries: Entry[]) {
  try {
    if (entries.length) store.setItem(DRAFT_STORAGE, JSON.stringify({ owner, entries: entries.slice(0, DRAFT_LIMIT) }));
    else store.removeItem(DRAFT_STORAGE);
    obsolete.delete(store);
    return true;
  } catch {
    return false;
  }
}

export function saveDraft(owner: string, key: string, text: string, store = browserStore(), now = Date.now()): boolean {
  if (!store) return false;
  const entries = loadRecords(store, owner, now, { edit: key });
  if (!entries) return false;
  const others = entries.filter((row) => row.key !== key);
  if (canSave(text) && writeRecords(store, owner, [{ key, text, at: now }, ...others])) return true;
  // A quota may still permit a smaller write. Drop only the stale version
  // of this question, keeping the full set of other drafts and their ages.
  if (entries.length > others.length && !writeRecords(store, owner, others)) {
    const hidden = obsolete.get(store) ?? new Set<string>();
    for (const row of entries) if (row.key === key) hidden.add(version(owner, key, row.at));
    obsolete.set(store, hidden);
  }
  return false;
}

/** A retry can come after another tab-local edit or an account change.
 * It never replaces a recovered question or deletes the previous version. */
export function retryDraft(owner: string, key: string, text: string, store = browserStore(), now = Date.now()): boolean {
  if (!store || !canSave(text)) return false;
  const entries = loadRecords(store, owner, now, { retry: true });
  if (!entries) return false;
  const current = entries.find((entry) => entry.key === key);
  if (current) return current.text === text;
  return writeRecords(store, owner, [{ key, text, at: now }, ...entries]);
}

export function clearDrafts(store = browserStore()) {
  try {
    store?.removeItem(DRAFT_STORAGE);
    if (store) obsolete.delete(store);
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
