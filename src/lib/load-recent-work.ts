import type { getAuthenticatedAppUser } from "@/lib/auth/session";
import type { CourseActivity } from "@/lib/course-return";
import { datesOnEarth } from "@/lib/due-today";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedAppUser>>["supabase"];

/**
 * Each course's latest chat and next exams, for the shortcuts on the home page.
 * The student's own date isn't known yet, so exams start from the earliest it
 * could be, with room for ones the browser then drops. An extra: empty when it can't be read.
 */
export async function loadRecentWork(supabase: Supabase): Promise<CourseActivity[]> {
  const { data, error } = await supabase.from("polya_courses")
    .select("id,user_id,polya_conversations(id,course_id,user_id,exam_id,title,last_message_at),polya_exams(id,course_id,user_id,title,exam_date)")
    .is("polya_conversations.exam_id", null)
    .not("polya_conversations.last_message_at", "is", null)
    .order("last_message_at", { referencedTable: "polya_conversations", ascending: false })
    .limit(1, { referencedTable: "polya_conversations" })
    .gte("polya_exams.exam_date", datesOnEarth(Date.now()).earliest)
    .order("exam_date", { referencedTable: "polya_exams", ascending: true })
    .limit(4, { referencedTable: "polya_exams" });
  if (error) {
    console.warn("[polya] recent work didn't load:", error.message);
    return [];
  }
  return data as CourseActivity[];
}
