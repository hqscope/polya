import { unfinishedTasks, type PlanItem, type StudyPlan } from "../../supabase/functions/_shared/coach-blocks.ts";

export interface ExamReturn {
  heading: string;
  hasPlan: boolean;
  today: PlanItem[];
  /** Unfinished tasks from earlier days. */
  late: PlanItem[];
  canRefit: boolean;
}

const REFIT_LIMIT = 12;

/** Where a student stands when they come back to an exam; null once it has passed. */
export function examReturn({ title, examDate, plan, today }: {
  title: string;
  examDate: string | null;
  plan: StudyPlan | null;
  today: string;
}): ExamReturn | null {
  const daysLeft = examDate ? Math.round((Date.parse(examDate) - Date.parse(today)) / 86_400_000) : null;
  if (daysLeft !== null && daysLeft < 0) return null;
  const days = plan?.days ?? [];
  const late = unfinishedTasks(plan, today);
  return {
    heading: daysLeft === null ? `Welcome back to ${title}`
      : daysLeft === 0 ? `${title} is today`
      : daysLeft === 1 ? `${title} is tomorrow`
      : `${daysLeft} days until ${title}`,
    hasPlan: days.length > 0,
    today: days.filter((day) => day.date === today).flatMap((day) => day.items),
    late,
    canRefit: late.length > 0 && daysLeft !== 0,
  };
}

/** Names the tasks, so the student sees what they're asking for. */
export function refitRequest(late: readonly PlanItem[]): string {
  return `I didn’t finish these from earlier in my plan. Fit them into the days I have left, or tell me which to skip:\n${
    late.slice(0, REFIT_LIMIT).map((task) => `- ${task.text.trim()}`).join("\n")}`;
}
