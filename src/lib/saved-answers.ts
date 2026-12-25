import type { SupabaseClient } from "@supabase/supabase-js";

import { isRecordId } from "../../supabase/functions/_shared/material-focus.ts";

// Saved answers live in the student's account. Local storage holds only message
// IDs: the account's list as last read, and the changes still to be sent.
export const SAVED_ANSWER_LIMIT = 100;
const BATCH = 100;
const SYNC_TIMEOUT_MS = 20_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface SavedList {
  /** Newest first, as last read from the account. */
  account: string[];
  /** When an answer was saved, or null when it was removed. */
  waiting: Record<string, string | null>;
  /** What `deviceOnlyKey` was last given, so changes made there since can be told apart. */
  copied: string[];
}

export function savedAnswersKey(userId: string, courseId: string) {
  return isRecordId(userId) && isRecordId(courseId) ? `polya.saved-answers.v2.${userId}.${courseId}` : null;
}

/**
 * Where answers were saved while they stayed in one browser: a list of IDs, newest first.
 * It's kept up to date for a tab, or a release, that still reads and changes only this.
 */
export const deviceOnlyKey = (key: string) => key.replace(".v2.", ".v1.");
// Those had no time of their own. The same one on every read lets a finished send be recognized.
const deviceOnlyTime = (index: number) => new Date(Date.UTC(2026, 11, 25) - index * 1000).toISOString();

function recordIds(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter(isRecordId).map((id) => id.toLowerCase()))] : [];
}

function parsed(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
}

function readList(store: Store, key: string): SavedList {
  const stored = parsed(store.getItem(key));
  const list: SavedList = { account: [], waiting: {}, copied: [] };
  if (stored && typeof stored === "object") {
    if ("account" in stored) list.account = recordIds(stored.account);
    if ("copied" in stored) list.copied = recordIds(stored.copied);
    if ("waiting" in stored && stored.waiting && typeof stored.waiting === "object") {
      for (const [id, at] of Object.entries(stored.waiting)) {
        if (isRecordId(id) && (at === null || (typeof at === "string" && Number.isFinite(Date.parse(at))))) list.waiting[id] = at;
      }
    }
  }
  const saved = new Set(listed(list));
  const deviceOnly = recordIds(parsed(store.getItem(deviceOnlyKey(key))));
  deviceOnly.forEach((id, index) => {
    if (!list.copied.includes(id) && !saved.has(id)) list.waiting[id] = deviceOnlyTime(index);
  });
  for (const id of list.copied) if (!deviceOnly.includes(id) && saved.has(id)) list.waiting[id] = null;
  return list;
}

function listed({ account, waiting }: SavedList): string[] {
  const added = Object.entries(waiting).filter((entry): entry is [string, string] => entry[1] !== null)
    .sort(([, a], [, b]) => Date.parse(b) - Date.parse(a)).map(([id]) => id);
  return [...added, ...account.filter((id) => !(id in waiting))];
}

function writeList(store: Store, key: string, list: Omit<SavedList, "copied">) {
  const copied = listed({ ...list, copied: [] }).slice(0, SAVED_ANSWER_LIMIT);
  // This one first: if the next write fails, the difference is read as the same change.
  store.setItem(deviceOnlyKey(key), JSON.stringify(copied));
  store.setItem(key, JSON.stringify({ ...list, copied }));
}

/** Every saved answer, newest first, including ones the account doesn't have yet. */
export function savedAnswerIds(store: Store, key: string): string[] {
  return listed(readList(store, key));
}

export function changeSavedAnswer(store: Store, key: string | null, id: string, save: boolean, now = new Date()) {
  if (!key || !isRecordId(id)) return "unavailable";
  try {
    // Merge with edits from other tabs. An explicit remove must never save
    // an answer again if another tab removed it in the meantime.
    const current = savedAnswerIds(store, key);
    const answer = id.toLowerCase();
    if (current.includes(answer) === save) return "ok";
    if (save && current.length >= SAVED_ANSWER_LIMIT) return "full";
    const list = readList(store, key);
    writeList(store, key, { ...list, waiting: { ...list.waiting, [answer]: save ? now.toISOString() : null } });
    return "ok";
  } catch {
    return "unavailable";
  }
}

function batches(ids: string[]) {
  const groups: string[][] = [];
  for (let i = 0; i < ids.length; i += BATCH) groups.push(ids.slice(i, i + BATCH));
  return groups;
}

/** Sends this browser's changes to the account, then takes the account's list. A failure keeps every change to send later. */
export async function syncSavedAnswers(db: SupabaseClient, store: Store, { userId, courseId }: { userId: string; courseId: string }) {
  const key = savedAnswersKey(userId, courseId);
  if (!key) throw new Error("saved-answers-unavailable");
  const signal = AbortSignal.timeout(SYNC_TIMEOUT_MS);
  // Someone else can sign in from another tab at any point. Their account can't
  // see these answers, so its empty replies don't mean these were received.
  const checkAccount = async () => {
    const { data: { session } } = await db.auth.getSession();
    if (session?.user.id !== userId) throw new Error("saved-answers-unavailable");
  };
  await checkAccount();
  const before = readList(store, key);
  // Nothing is sent that this browser couldn't mark as sent afterwards.
  writeList(store, key, before);
  const sent = before.waiting;
  const ids = Object.keys(sent);
  // Keeps whatever changed while this was on its way.
  const received = (account: string[]) => writeList(store, key, {
    account,
    waiting: Object.fromEntries(Object.entries(readList(store, key).waiting).filter(([id, at]) => !(id in sent) || sent[id] !== at)),
  });

  for (const batch of batches(ids.filter((id) => sent[id] === null))) {
    const { error } = await db.from("polya_saved_answers").delete().eq("user_id", userId).in("message_id", batch).abortSignal(signal);
    if (error) throw new Error("saved-answers-unavailable");
  }
  for (const batch of batches(ids.filter((id) => sent[id] !== null))) {
    // One answer whose chat is gone would otherwise refuse the whole batch.
    const { data, error } = await db.from("polya_messages").select("id")
      .eq("user_id", userId).eq("role", "assistant").in("id", batch).abortSignal(signal);
    if (error || !data) throw new Error("saved-answers-unavailable");
    if (!data.length) continue;
    const { error: saveError } = await db.from("polya_saved_answers").upsert(
      data.map(({ id }) => ({ user_id: userId, message_id: id, saved_at: sent[id] })),
      { onConflict: "user_id,message_id", ignoreDuplicates: true },
    ).abortSignal(signal);
    if (saveError) throw new Error("saved-answers-unavailable");
  }

  await checkAccount();
  // Sent once: if the list can't be read now, sending these again later could bring back one removed on another device.
  received(savedAnswerIds(store, key));

  const { data, error } = await db.from("polya_saved_answers")
    .select("message_id, polya_messages!inner(polya_conversations!inner(course_id))")
    .eq("user_id", userId).eq("polya_messages.polya_conversations.course_id", courseId)
    .order("saved_at", { ascending: false }).order("message_id").limit(1000).abortSignal(signal);
  if (error || !data) throw new Error("saved-answers-unavailable");
  await checkAccount();
  received(recordIds(data.map((row) => row.message_id)));
}

export interface SavedAnswer {
  id: string;
  thread: string;
  title: string | null;
  content: string;
  created: string;
}

/** A question or a reply, and where it is. `exam` is set in an exam's study chat. */
export interface FoundMessage extends SavedAnswer {
  course: string;
  exam: string | null;
}

// Local IDs never authorize a conversation. Match both message and joined
// thread to the active account, course and regular tutor surface.
export function matchSavedAnswer(row: unknown, userId: string, courseId: string): SavedAnswer | null {
  if (!row || typeof row !== "object" || !("role" in row) || row.role !== "assistant") return null;
  const found = matchMessage(row, userId);
  if (found?.course !== courseId || found.exam !== null) return null;
  const { id, thread, title, content, created } = found;
  return { id, thread, title, content, created };
}

/** The student's own message, in any of their courses. */
export function matchMessage(row: unknown, userId: string): FoundMessage | null {
  if (!row || typeof row !== "object" ||
    !("id" in row) || !isRecordId(row.id) ||
    !("user_id" in row) || row.user_id !== userId ||
    !("conversation_id" in row) || !isRecordId(row.conversation_id) ||
    !("created_at" in row) || typeof row.created_at !== "string" ||
    !("content" in row) || typeof row.content !== "string" ||
    !("polya_conversations" in row)) return null;
  const thread = row.polya_conversations;
  if (!thread || typeof thread !== "object" ||
    !("user_id" in thread) || thread.user_id !== userId ||
    !("course_id" in thread) || !isRecordId(thread.course_id) ||
    !("exam_id" in thread) || (thread.exam_id !== null && !isRecordId(thread.exam_id)) ||
    !("id" in thread) || thread.id !== row.conversation_id) return null;
  const title = "title" in thread && typeof thread.title === "string" ? thread.title : null;
  return {
    id: row.id, thread: row.conversation_id, title, content: row.content, created: row.created_at,
    course: thread.course_id, exam: thread.exam_id,
  };
}

export function answerIndex(messages: readonly { role: string; id?: string }[], id?: string): number | null {
  if (!isRecordId(id)) return null;
  const index = messages.findIndex((message) => message.role === "assistant" && message.id === id);
  return index < 0 ? null : index;
}

/** Where a linked message is, whether the student or Polya wrote it. */
export function messageIndex(messages: readonly { id?: string }[], id?: string): number | null {
  if (!isRecordId(id)) return null;
  const index = messages.findIndex((message) => message.id === id);
  return index < 0 ? null : index;
}
