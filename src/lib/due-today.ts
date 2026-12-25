import { asPlan, type PlanDay, type PlanItem } from "../../supabase/functions/_shared/coach-blocks.ts";
import { reservedQuestions, reviewQueue, shortReview } from "./review-queue.ts";
import type { AttemptRow, ExamRow, MockRow, QuestionRow, TopicRow } from "./study.ts";

export type DueExam = Pick<ExamRow, "id" | "course_id" | "title" | "exam_date">;
type InExam<T> = T & { exam_id: string };

interface ExamLink {
  examId: string;
  courseId: string;
  examTitle: string;
  exam_date: string | null;
  href: string;
}

export interface DueRow extends ExamLink {
  due: number;
  /** How many the first short set holds. */
  first: number;
}

export interface PlannedExam extends ExamLink {
  days: PlanDay[];
}

/** Leaves out exams dated before `today` (YYYY-MM-DD). */
export function upcomingExams<T extends { exam_date: string | null }>(exams: readonly T[], today: string): T[] {
  return exams.filter((exam) => !exam.exam_date || exam.exam_date >= today);
}

/** The calendar dates in the last and first time zones, UTC-12 and UTC+14. The student's own is between them. */
export function datesOnEarth(now: number): { earliest: string; latest: string } {
  const dateAt = (hours: number) => new Date(now + hours * 3_600_000).toISOString().slice(0, 10);
  return { earliest: dateAt(-12), latest: dateAt(14) };
}

/** Missed questions ready to retry, one row per exam, soonest exam first. */
export function dueToday(input: {
  exams: readonly DueExam[];
  topics: readonly InExam<Pick<TopicRow, "id" | "title">>[];
  questions: readonly InExam<QuestionRow>[];
  attempts: readonly InExam<AttemptRow>[];
  mocks: readonly InExam<Pick<MockRow, "status" | "question_ids">>[];
  now: number;
}): DueRow[] {
  const inExam = <T>(rows: readonly InExam<T>[], id: string) => rows.filter((row) => row.exam_id === id);
  return [...input.exams]
    .sort((a, b) => (a.exam_date ?? "9999").localeCompare(b.exam_date ?? "9999"))
    .flatMap((exam) => {
      const reserved = reservedQuestions(inExam(input.mocks, exam.id));
      if (!reserved.known) return [];
      const { due } = reviewQueue({
        topics: inExam(input.topics, exam.id),
        questions: inExam(input.questions, exam.id),
        attempts: inExam(input.attempts, exam.id),
        reservedIds: reserved.ids,
        now: input.now,
      });
      return due.length === 0 ? [] : [{
        examId: exam.id,
        courseId: exam.course_id,
        examTitle: exam.title,
        due: due.length,
        first: shortReview(due).length,
        href: `/app/courses/${exam.course_id}/study/${exam.id}?review=due`,
        exam_date: exam.exam_date,
      }];
    });
}

/** Each exam's plan for the dates it could be today, wherever the student is. */
export function plannedNear(exams: readonly (DueExam & { plan: unknown })[], dates: { earliest: string; latest: string }): PlannedExam[] {
  return exams.flatMap((exam) => {
    const days = (asPlan(exam.plan)?.days ?? []).filter((day) =>
      day.items.length > 0 && day.date >= dates.earliest && day.date <= dates.latest);
    return days.length === 0 ? [] : [{
      examId: exam.id,
      courseId: exam.course_id,
      examTitle: exam.title,
      exam_date: exam.exam_date,
      href: `/app/courses/${exam.course_id}/study/${exam.id}`,
      days,
    }];
  });
}

/** The day's plan tasks and missed questions together, one entry per exam not dated before `today`, soonest exam first. */
export function todayByExam({ rows, planned, today, planDay = today }: {
  rows: readonly DueRow[];
  planned: readonly PlannedExam[];
  today: string;
  planDay?: string;
}): { exam: ExamLink; tasks: PlanItem[]; review: DueRow | null }[] {
  const reviews = new Map(rows.map((row) => [row.examId, row]));
  const withTasks = planned.flatMap((exam) => {
    const tasks = exam.days.filter((day) => day.date === planDay).flatMap((day) => day.items);
    return tasks.length === 0 ? [] : [{ exam, tasks, review: reviews.get(exam.examId) ?? null }];
  });
  const shown = new Set(withTasks.map(({ exam }) => exam.examId));
  return [...withTasks, ...rows.filter((row) => !shown.has(row.examId)).map((row) => ({ exam: row, tasks: [], review: row }))]
    .filter(({ exam }) => !exam.exam_date || exam.exam_date >= today)
    .sort((a, b) => (a.exam.exam_date ?? "9999").localeCompare(b.exam.exam_date ?? "9999"));
}
