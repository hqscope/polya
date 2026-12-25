import { isRecordId } from "../../supabase/functions/_shared/material-focus.ts";
import { conversationTitle, relativeTime } from "./conversations.ts";
import { examDateLabel } from "./study.ts";

interface Owned {
  id: string;
  user_id: string;
  course_id: string;
  title: string | null;
}

export interface CourseActivity {
  id: string;
  user_id: string;
  polya_conversations?: (Owned & { exam_id: string | null; last_message_at: string | null })[];
  polya_exams?: OwnedExam[];
}

export type OwnedExam = Owned & { exam_date: string | null; plan?: unknown };

export interface CourseShortcut {
  courseId: string;
  href: string;
  title: string;
  when: string;
}

/** Use identical ownership, calendar and link checks for the summary and the full study week. */
export function upcomingExam(exam: OwnedExam, userId: string, courseId: string, today: string, now: Date) {
  if (exam.user_id !== userId || exam.course_id !== courseId || !isRecordId(courseId) || !isRecordId(exam.id)) return null;
  const date = exam.exam_date;
  if (!date || date < today || !/^\d{4}-\d\d-\d\d$/.test(date)) return null;
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime()) || !parsed.toISOString().startsWith(date)) return null;
  return {
    courseId, href: `/app/courses/${courseId}/study/${exam.id}`, title: exam.title?.trim() || "Exam",
    when: examDateLabel(date, now) ?? date, date,
  };
}

// Recheck the roster and both sides of the join before building a deep link.
// The destination independently verifies ownership and current course rules.
export function courseShortcuts(
  rows: CourseActivity[],
  userId: string,
  courses: readonly { id: string }[],
  today: string,
  now: Date,
) {
  const visible = new Set(courses.map((course) => course.id));
  const upcoming: (CourseShortcut & { date: string })[] = [];
  let recent: CourseShortcut | null = null;
  let latest = -Infinity;
  for (const row of rows) {
    if (row.user_id !== userId || !visible.has(row.id) || !isRecordId(row.id)) continue;
    const owns = (item: Owned) => item.user_id === userId && item.course_id === row.id && isRecordId(item.id);
    const base = `/app/courses/${row.id}`;
    for (const thread of row.polya_conversations ?? []) {
      if (!owns(thread) || thread.exam_id !== null || !thread.last_message_at) continue;
      const stamp = Date.parse(thread.last_message_at);
      if (!Number.isFinite(stamp) || stamp <= latest) continue;
      latest = stamp;
      recent = {
        courseId: row.id, href: `${base}?c=${thread.id}`, title: conversationTitle(thread.title),
        when: relativeTime(thread.last_message_at, now),
      };
    }
    for (const exam of row.polya_exams ?? []) {
      const shortcut = upcomingExam(exam, userId, row.id, today, new Date(`${today}T12:00:00`));
      if (shortcut) upcoming.push(shortcut);
    }
  }
  return { recent, exams: upcoming.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 2) };
}

export function coursePinKey(userId: string | null) {
  return isRecordId(userId) ? `polya.course-pins.v1.${userId}` : null;
}

export function visiblePins(raw: string | null, courses: readonly { id: string }[]): string[] {
  if (!raw) return [];
  const active = new Set(courses.map((course) => course.id));
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((id): id is string => isRecordId(id) && active.has(id)))];
  } catch {
    return [];
  }
}

/** Merge with other tabs on every explicit change. Persist IDs alone. */
export function changeCoursePin(
  store: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string, courses: readonly { id: string }[], id: string, pin: boolean,
) {
  if (!isRecordId(id) || !courses.some((course) => course.id === id)) return false;
  const existing = visiblePins(store.getItem(key), courses);
  const next = existing.filter((value) => value !== id);
  if (pin) next.unshift(id);
  if (next.length) store.setItem(key, JSON.stringify(next));
  else store.removeItem(key);
  return true;
}
