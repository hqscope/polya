import type { SupabaseClient } from "@supabase/supabase-js";

import { matchMessage, type SavedAnswer } from "./saved-answers.ts";

export const MESSAGE_RESULTS = 20;

export interface MessageHit extends SavedAnswer {
  mine: boolean;
}

// Each word becomes its own literal test. `*` is a wildcard in the request
// and can't be escaped there, so it matches any one character.
export function messagePatterns(query: string): string[] {
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.some((word) => word.length >= 3)) return [];
  return words.map((word) => `%${word.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "_")}%`);
}

/** The student's own questions and Polya's replies in one course, newest first. */
export async function searchMessages(
  db: SupabaseClient, { userId, courseId, query, signal }: { userId: string; courseId: string; query: string; signal: AbortSignal },
): Promise<MessageHit[]> {
  let request = db.from("polya_messages")
    .select("id,user_id,role,conversation_id,content,created_at,polya_conversations!inner(id,user_id,course_id,exam_id,title)")
    .eq("user_id", userId)
    .eq("polya_conversations.user_id", userId).eq("polya_conversations.course_id", courseId)
    .is("polya_conversations.exam_id", null);
  for (const pattern of messagePatterns(query)) request = request.ilike("content", pattern);
  const { data, error } = await request.order("created_at", { ascending: false }).limit(MESSAGE_RESULTS).abortSignal(signal);
  if (error || !data) throw new Error("search-unavailable");
  return data.flatMap((row) => {
    const hit = matchMessage(row, userId, courseId);
    return hit ? [{ ...hit, mine: row.role === "user" }] : [];
  });
}
