"use server";

import { getAuthenticatedAppUser } from "@/lib/auth/session";
import { sourceLines } from "@/lib/missed-questions";
import type { TutorSource } from "@/lib/sse";
import { closeKeySources } from "../../../supabase/functions/_shared/closed-sources.ts";

/** What a question was written from, with answer keys closed before anything is sent. Null when it can't be read. */
export async function questionSources(questionId: string): Promise<TutorSource[] | null> {
  const { user, supabase, outage } = await getAuthenticatedAppUser();
  if (outage || !user) return null;
  const { data: question, error } = await supabase.from("polya_practice_questions")
    .select("course_id, sources").eq("id", questionId).eq("user_id", user.id).maybeSingle();
  if (error || !question) return null;
  const policy = await supabase.from("polya_course_policies").select("mode").eq("course_id", question.course_id).maybeSingle();
  if (policy.error) return null;
  return (await closeKeySources(supabase, policy.data?.mode ?? "guided", [question.sources]))[0]!;
}

/**
 * Where each question came from, as lines for a printed sheet. Answer keys stay off paper in every
 * study mode. Null when it can't be read.
 */
export async function printSources(questionIds: string[]): Promise<Record<string, string[]> | null> {
  const { user, supabase, outage } = await getAuthenticatedAppUser();
  if (outage || !user) return null;
  const { data: rows, error } = await supabase.from("polya_practice_questions")
    .select("id, sources").in("id", questionIds).eq("user_id", user.id);
  if (error) return null;
  const lists: TutorSource[][] = await closeKeySources(supabase, "guided", rows.map((row) => row.sources));
  // Lists come back empty when the files couldn't be checked.
  if (lists.some((list, i) => !list.length && rows[i]!.sources?.length)) return null;
  return Object.fromEntries(rows.map((row, i) => [row.id, sourceLines(lists[i]!)]));
}
