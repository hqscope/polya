import { isRecordId } from "../../supabase/functions/_shared/material-focus.ts";

// Local storage holds only message IDs, newest first. Fetch content through
// the signed-in student's course when they open the Saved answers list.
export const SAVED_ANSWER_LIMIT = 100;

export function savedAnswersKey(userId: string, courseId: string) {
  return isRecordId(userId) && isRecordId(courseId) ? `polya.saved-answers.v1.${userId}.${courseId}` : null;
}

export function savedAnswerIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const ids = new Set<string>();
    for (const id of parsed as unknown[]) {
      if (isRecordId(id)) ids.add(id.toLowerCase());
      if (ids.size === SAVED_ANSWER_LIMIT) break;
    }
    return [...ids];
  } catch {
    return [];
  }
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function changeSavedAnswer(store: Store, key: string | null, id: string, save: boolean) {
  if (!key || !isRecordId(id)) return "unavailable";
  try {
    // Merge with edits from other tabs. An explicit remove must never save
    // an answer again if another tab removed it in the meantime.
    const current = savedAnswerIds(store.getItem(key));
    const answer = id.toLowerCase();
    if (current.includes(answer) === save) return "ok";
    if (save && current.length >= SAVED_ANSWER_LIMIT) return "full";
    const next = save ? [answer, ...current] : current.filter((item) => item !== answer);
    if (next.length) store.setItem(key, JSON.stringify(next));
    else store.removeItem(key);
    return "ok";
  } catch {
    return "unavailable";
  }
}

export interface SavedAnswer {
  id: string;
  thread: string;
  title: string | null;
  content: string;
  created: string;
}

// Local IDs never authorize a conversation. Match both message and joined
// thread to the active account, course and regular tutor surface.
export function matchSavedAnswer(row: unknown, userId: string, courseId: string): SavedAnswer | null {
  return row && typeof row === "object" && "role" in row && row.role === "assistant"
    ? matchMessage(row, userId, courseId) : null;
}

/** A question or a reply, checked the same way. */
export function matchMessage(row: unknown, userId: string, courseId: string): SavedAnswer | null {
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
    !("course_id" in thread) || thread.course_id !== courseId ||
    !("exam_id" in thread) || thread.exam_id !== null ||
    !("id" in thread) || thread.id !== row.conversation_id) return null;
  const title = "title" in thread && typeof thread.title === "string" ? thread.title : null;
  return { id: row.id, thread: row.conversation_id, title, content: row.content, created: row.created_at };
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
