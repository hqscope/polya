import { reservedQuestions, reviewQueue, shortReview } from "./review-queue.ts";
import type { AttemptRow, ExamRow, MockRow, QuestionRow, TopicRow } from "./study.ts";

export type DueExam = Pick<ExamRow, "id" | "course_id" | "title" | "exam_date">;
type InExam<T> = T & { exam_id: string };

export interface DueRow {
  examId: string;
  courseId: string;
  examTitle: string;
  due: number;
  /** How many the first short set holds. */
  first: number;
  href: string;
  exam_date: string | null;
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
