import { isRecordId } from "../../supabase/functions/_shared/material-focus.ts";
import { conversationTitle } from "./conversations.ts";
import { courseMatches, courseWords } from "./course-search.ts";

export function conversationPinsKey(user: string, course: string): string | null {
  return isRecordId(user) && isRecordId(course) ? `polya.pinned-threads.v1.${user}.${course}` : null;
}

// Pins only promote rows already returned for this student and course. Never
// look up a stored ID or use one to construct a link.
export function pinnedThreads(raw: string | null): Set<string> {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.filter(isRecordId).map((id) => id.toLowerCase()));
    } catch { /* A damaged entry should never prevent browsing. */ }
  }
  return new Set();
}

export function setThreadPin(store: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string, id: string, pin: boolean) {
  if (!isRecordId(id)) throw new Error("invalid-thread");
  // Read the latest choice, including edits in other tabs. Repeating an
  // unpin after another tab removed it must never pin the thread again.
  const ids = pinnedThreads(store.getItem(key));
  if (pin) ids.add(id.toLowerCase());
  else ids.delete(id.toLowerCase());
  if (ids.size) store.setItem(key, JSON.stringify([...ids]));
  else store.removeItem(key);
  return ids;
}

const month = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const fullDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

// Compare local calendar dates. A clock change can make a day 23 or 25 hours.
function day(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function historyRow(row: unknown, user: string, course: string, now: Date) {
  if (!row || typeof row !== "object" ||
    !("user_id" in row) || row.user_id !== user ||
    !("course_id" in row) || row.course_id !== course ||
    !("exam_id" in row) || row.exam_id !== null ||
    !("id" in row) || !isRecordId(row.id) ||
    !("last_message_at" in row) || typeof row.last_message_at !== "string") return null;
  const date = new Date(row.last_message_at);
  if (!Number.isFinite(date.getTime())) return null;
  const age = Math.max(0, day(now) - day(date));
  const title = "title" in row && typeof row.title === "string" ? row.title : null;
  const period = month.format(date);
  const section = age === 0 ? "Today" : age === 1 ? "Yesterday" : period;
  const when = age < 2 ? time.format(date) : shortDate.format(date);
  return {
    id: row.id.toLowerCase(), title: conversationTitle(title), searchTitle: title?.trim() || "Conversation",
    age, month: period, section, when,
    // A pinned item sits outside its normal date heading.
    pinDate: age < 2 ? `${section}, ${when}` : fullDate.format(date),
  };
}

export type HistoryRow = NonNullable<ReturnType<typeof historyRow>>;

export function matchingThreads(rows: HistoryRow[], query: string, filter: string, pins: ReadonlySet<string>) {
  const words = courseWords(query);
  const pinned: HistoryRow[] = [];
  const rest: HistoryRow[] = [];
  for (const row of rows) {
    const pin = pins.has(row.id);
    const included = !filter || (filter === "pinned" && pin) || (filter === "today" && row.age === 0) ||
      (filter === "week" && row.age < 7) || (filter === "month" && row.age < 30) || filter === row.month;
    if (included && courseMatches(words, row.searchTitle)) (pin ? pinned : rest).push(row);
  }
  return [...pinned, ...rest];
}
