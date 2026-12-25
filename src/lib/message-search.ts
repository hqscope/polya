import type { SupabaseClient } from "@supabase/supabase-js";

import { matchMessage, type FoundMessage } from "./saved-answers.ts";

export const MESSAGE_RESULTS = 20;
const EXAM_RESULTS = 8;

export interface MessageHit extends FoundMessage {
  mine: boolean;
  courseName: string;
}

export interface ExamHit {
  id: string;
  title: string;
  course: string;
  courseName: string;
}

interface Search {
  userId: string;
  query: string;
  signal: AbortSignal;
}

// Each word becomes its own literal test. `*` is a wildcard in the request
// and can't be escaped there, so it matches any one character.
export function messagePatterns(query: string): string[] {
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  return words.some((word) => word.length >= 3) ? words.map(literalPattern) : [];
}

/** The same for names, which are short enough to look through for "HW 4". */
export function namePatterns(query: string): string[] {
  return query.trim().split(/\s+/).filter(Boolean).slice(0, 8).map(literalPattern);
}

function literalPattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "_")}%`;
}

/** A course's short name, the way a student says it: its code when it has one. */
export function courseShortName(course: unknown): string {
  if (!course || typeof course !== "object") return "";
  const code = "code" in course && typeof course.code === "string" ? course.code.trim() : "";
  return code || ("name" in course && typeof course.name === "string" ? course.name.trim() : "");
}

/** Where a message opens: its chat, or its exam's study page. */
export function messageHref({ course, exam, thread, id }: Pick<FoundMessage, "course" | "exam" | "thread" | "id">): string {
  return exam ? `/app/courses/${course}/study/${exam}?answer=${id}` : `/app/courses/${course}?c=${thread}&answer=${id}`;
}

/** The student's own questions and Polya's replies in every course and exam, newest first. */
export async function searchMessages(db: SupabaseClient, { userId, query, signal }: Search): Promise<MessageHit[]> {
  let request = db.from("polya_messages")
    .select("id,user_id,role,conversation_id,content,created_at,polya_conversations!inner(id,user_id,course_id,exam_id,title,polya_courses(name,code),polya_exams(title))")
    .eq("user_id", userId)
    .eq("polya_conversations.user_id", userId)
    // Notes an exam keeps for itself, like "answered the practice question", aren't something the student wrote.
    .is("meta->>kind", null);
  for (const pattern of messagePatterns(query)) request = request.ilike("content", pattern);
  const { data, error } = await request.order("created_at", { ascending: false }).limit(MESSAGE_RESULTS).abortSignal(signal);
  if (error || !data) throw new Error("search-unavailable");
  return (data as unknown[]).flatMap((row) => {
    const hit = matchMessage(row, userId);
    if (!hit) return [];
    const { role, polya_conversations: thread } = row as {
      role: string; polya_conversations: { polya_courses?: unknown; polya_exams?: { title?: string } | null };
    };
    // An exam can be renamed after its study chat began.
    return [{ ...hit, title: thread.polya_exams?.title ?? hit.title, mine: role === "user", courseName: courseShortName(thread.polya_courses) }];
  });
}

/** Exams in every course, by name. A chat is named after its first question, so the message search already finds it. */
export async function searchExams(db: SupabaseClient, { userId, query, signal }: Search): Promise<ExamHit[]> {
  let request = db.from("polya_exams").select("id,course_id,title,polya_courses(name,code)").eq("user_id", userId);
  for (const pattern of messagePatterns(query)) request = request.ilike("title", pattern);
  const { data, error } = await request.order("created_at", { ascending: false }).limit(EXAM_RESULTS).abortSignal(signal);
  if (error || !data) throw new Error("search-unavailable");
  return data.map(({ id, title, course_id, polya_courses }) => ({ id, title, course: course_id, courseName: courseShortName(polya_courses) }));
}
