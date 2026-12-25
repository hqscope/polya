"use server";

import { getAuthenticatedAppUser } from "@/lib/auth/session";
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
