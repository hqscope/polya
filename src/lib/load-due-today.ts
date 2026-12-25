import type { getAuthenticatedAppUser } from "@/lib/auth/session";
import { datesOnEarth, dueToday, plannedNear, upcomingExams, type DueExam } from "@/lib/due-today";
import type { AttemptRow, MockRow, QuestionRow, TopicRow } from "@/lib/study";
import { dueReviews } from "../../supabase/functions/_shared/study-progress.ts";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedAppUser>>["supabase"];
type InExam<T> = T & { exam_id: string };

// Sent as a list in the request, which has to stay short.
const QUESTION_LIMIT = 100;

/** The date in US Central time, the closest guess before the browser gives the student's own. */
const centralDate = (now: number) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

export async function loadDueToday(supabase: Supabase, userId: string) {
  const now = Date.now();
  const dates = datesOnEarth(now);
  // Extras on the home page: whatever can't be read, the page opens without.
  const none = { rows: [], planned: [], latestDate: dates.latest, likelyDate: centralDate(now) };
  const [exams, topics, attempts, mocks] = await Promise.all([
    supabase.from("polya_exams").select("id, course_id, title, exam_date, plan").eq("user_id", userId),
    supabase.from("polya_study_topics").select("id, exam_id, title").eq("user_id", userId),
    supabase
      .from("polya_practice_attempts")
      .select("exam_id, question_id, topic_id, score, all_correct, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase
      .from("polya_mock_exams")
      .select("exam_id, status, question_ids")
      .eq("user_id", userId)
      .neq("status", "submitted"),
  ]);
  if (exams.error) {
    console.warn("[polya] today's work didn't load:", exams.error.message);
    return none;
  }
  const upcoming = upcomingExams(exams.data as (DueExam & { plan: unknown })[], dates.earliest);
  const plans = { ...none, planned: plannedNear(upcoming, dates) };
  const error = topics.error ?? attempts.error ?? mocks.error;
  if (error) {
    console.warn("[polya] due questions didn't load:", error.message);
    return plans;
  }
  const ids = new Set(upcoming.map((exam) => exam.id));
  const tries = ((attempts.data ?? []) as InExam<AttemptRow>[]).filter((attempt) => ids.has(attempt.exam_id));
  const { questionIds } = dueReviews({ topics: [], attempts: tries, now, limit: QUESTION_LIMIT });
  if (questionIds.length === 0) return plans;

  const questions = await supabase
    .from("polya_practice_questions")
    .select("id, exam_id, topic_id, stem, parts, status, origin, hide_topic")
    .in("id", questionIds);
  if (questions.error) {
    console.warn("[polya] due questions didn't load:", questions.error.message);
    return plans;
  }
  const rows = dueToday({
    exams: upcoming,
    topics: (topics.data ?? []) as InExam<TopicRow>[],
    questions: (questions.data ?? []) as InExam<QuestionRow>[],
    attempts: tries,
    mocks: (mocks.data ?? []) as InExam<MockRow>[],
    now,
  });
  return { ...plans, rows };
}
