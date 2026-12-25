import type { getAuthenticatedAppUser } from "@/lib/auth/session";
import { datesOnEarth } from "@/lib/due-today";
import { loadDueToday } from "@/lib/load-due-today";
import { nextStep, soonestByDate, type NextStep } from "@/lib/next-step";
import type { AttemptRow, MockRow, TopicRow } from "@/lib/study";
import { asPlan } from "../../supabase/functions/_shared/coach-blocks.ts";

type Supabase = Awaited<ReturnType<typeof getAuthenticatedAppUser>>["supabase"];
type InExam<T> = T & { exam_id: string };

export interface ExamStep {
  examId: string;
  examTitle: string;
  step: NextStep;
}

/** The soonest exam's next step, for each date it could be where the student is. */
export async function loadNextStep(
  supabase: Supabase,
  courseExams: readonly { id: string; title: string; exam_date: string | null; plan: unknown }[],
  files: readonly { status: string }[],
): Promise<Record<string, ExamStep>> {
  const soonest = soonestByDate(courseExams, datesOnEarth(Date.now()));
  if (soonest.length === 0) return {};
  const ids = [...new Set(soonest.map(({ exam }) => exam.id))];
  const [topics, attempts, mocks, dueWork] = await Promise.all([
    supabase.from("polya_study_topics").select("id, exam_id, position, title").in("exam_id", ids),
    supabase
      .from("polya_practice_attempts")
      .select("exam_id, question_id, topic_id, topic_ids, score, all_correct, created_at")
      .in("exam_id", ids)
      .order("created_at", { ascending: false })
      .limit(2000),
    supabase
      .from("polya_mock_exams")
      .select("id, exam_id, title, status")
      .in("exam_id", ids)
      .order("submitted_at", { ascending: false, nullsFirst: true })
      .order("created_at", { ascending: false }),
    loadDueToday(supabase),
  ]);
  const error = topics.error ?? attempts.error ?? mocks.error;
  if (error) {
    console.warn("[polya] the next step didn't load:", error.message);
    return {};
  }
  const inExam = <T,>(rows: unknown, id: string) => (rows as InExam<T>[]).filter((row) => row.exam_id === id);
  const byDate: Record<string, ExamStep> = {};
  for (const { today, exam } of soonest) {
    const review = dueWork.rows.find((row) => row.examId === exam.id);
    const step = nextStep({
      exam: { exam_date: exam.exam_date, plan: asPlan(exam.plan) },
      today,
      topics: inExam<TopicRow>(topics.data, exam.id),
      attempts: inExam<AttemptRow>(attempts.data, exam.id),
      due: { count: review?.due ?? 0, first: review?.first ?? 0 },
      mocks: inExam<MockRow>(mocks.data, exam.id),
      files,
    });
    if (step) byDate[today] = { examId: exam.id, examTitle: exam.title, step };
  }
  return byDate;
}
