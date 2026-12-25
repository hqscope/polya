import type { getAuthenticatedAppUser } from "@/lib/auth/session";
import { datesOnEarth, dueToday, upcomingExams, type DueExam, type DueRow } from "@/lib/due-today";
import type { AttemptRow, MockRow, QuestionRow, TopicRow } from "@/lib/study";
import { dueReviews } from "../../supabase/functions/_shared/study-progress.ts";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedAppUser>>["supabase"];
type InExam<T> = T & { exam_id: string };

// Sent as a list in the request, which has to stay short.
const QUESTION_LIMIT = 100;

export async function loadDueToday(supabase: Supabase, userId: string) {
  const now = Date.now();
  return { rows: await dueRows(supabase, userId, now), latestDate: datesOnEarth(now).latest };
}

/** An extra on the home page: when it can't be read, the page opens without it. */
async function dueRows(supabase: Supabase, userId: string, now: number): Promise<DueRow[]> {
  const [exams, topics, attempts, mocks] = await Promise.all([
    supabase.from("polya_exams").select("id, course_id, title, exam_date").eq("user_id", userId),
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
  const error = exams.error ?? topics.error ?? attempts.error ?? mocks.error;
  if (error) {
    console.warn("[polya] due questions didn't load:", error.message);
    return [];
  }
  const upcoming = upcomingExams((exams.data ?? []) as DueExam[], datesOnEarth(now).earliest);
  const ids = new Set(upcoming.map((exam) => exam.id));
  const tries = ((attempts.data ?? []) as InExam<AttemptRow>[]).filter((attempt) => ids.has(attempt.exam_id));
  const { questionIds } = dueReviews({ topics: [], attempts: tries, now, limit: QUESTION_LIMIT });
  if (questionIds.length === 0) return [];

  const questions = await supabase
    .from("polya_practice_questions")
    .select("id, exam_id, topic_id, stem, parts, status, origin, hide_topic")
    .in("id", questionIds);
  if (questions.error) {
    console.warn("[polya] due questions didn't load:", questions.error.message);
    return [];
  }
  return dueToday({
    exams: upcoming,
    topics: (topics.data ?? []) as InExam<TopicRow>[],
    questions: (questions.data ?? []) as InExam<QuestionRow>[],
    attempts: tries,
    mocks: (mocks.data ?? []) as InExam<MockRow>[],
    now,
  });
}
