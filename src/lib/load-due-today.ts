import type { getAuthenticatedAppUser } from "@/lib/auth/session";
import { datesOnEarth, dueToday, plannedNear, upcomingExams, type DueExam, type DueRow } from "@/lib/due-today";
import { homeStep, type HomeStep } from "@/lib/next-step";
import type { AttemptRow, MockRow, QuestionRow, TopicRow } from "@/lib/study";
import { dueReviews } from "../../supabase/functions/_shared/study-progress.ts";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedAppUser>>["supabase"];
type InExam<T> = T & { exam_id: string };

// Sent as a list in the request, which has to stay short.
const QUESTION_LIMIT = 100;

/** The date in US Central time, the closest guess before the browser gives the student's own. */
const centralDate = (now: number) => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

export async function loadDueToday(supabase: Supabase) {
  const now = Date.now();
  const dates = datesOnEarth(now);
  // Extras on the home page: whatever can't be read, the page opens without.
  const none = { rows: [], planned: [], steps: {} as Record<string, HomeStep>, latestDate: dates.latest, likelyDate: centralDate(now), loadedAt: now };
  const [exams, topics, attempts, mocks] = await Promise.all([
    supabase.from("polya_exams").select("id, course_id, title, exam_date, plan"),
    supabase.from("polya_study_topics").select("id, exam_id, position, title"),
    supabase
      .from("polya_practice_attempts")
      .select("exam_id, question_id, topic_id, topic_ids, score, all_correct, created_at")
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase
      .from("polya_mock_exams")
      .select("id, exam_id, title, status, question_ids")
      .order("submitted_at", { ascending: false, nullsFirst: true })
      .order("created_at", { ascending: false }),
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
  const withStep = (rows: DueRow[]) => ({
    ...plans,
    rows,
    steps: homeStep({
      exams: upcoming,
      topics: (topics.data ?? []) as InExam<TopicRow>[],
      attempts: tries,
      mocks: (mocks.data ?? []) as InExam<MockRow>[],
      rows,
    }, dates),
  });
  const { questionIds } = dueReviews({ topics: [], attempts: tries, now, limit: QUESTION_LIMIT });
  if (questionIds.length === 0) return withStep([]);

  const questions = await supabase
    .from("polya_practice_questions")
    .select("id, exam_id, topic_id, stem, parts, status, origin, hide_topic")
    .in("id", questionIds);
  if (questions.error) {
    console.warn("[polya] due questions didn't load:", questions.error.message);
    return plans;
  }
  return withStep(dueToday({
    exams: upcoming,
    topics: (topics.data ?? []) as InExam<TopicRow>[],
    questions: (questions.data ?? []) as InExam<QuestionRow>[],
    attempts: tries,
    mocks: (mocks.data ?? []) as InExam<MockRow>[],
    now,
  }));
}
