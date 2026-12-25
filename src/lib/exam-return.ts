import type { StudyPlan } from "../../supabase/functions/_shared/coach-blocks.ts";

type PlanTask = StudyPlan["days"][number]["items"][number];

export interface ExamReturn {
  heading: string;
  hasPlan: boolean;
  today: PlanTask[];
  /** Unfinished tasks from earlier days. */
  late: PlanTask[];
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
  const key = (task: PlanTask) => task.text.trim().toLowerCase();
  const planned = new Set(days.filter((day) => day.date >= today).flatMap((day) => day.items.map(key)));
  const late = new Map<string, PlanTask>();
  for (const day of days) {
    if (day.date >= today) continue;
    for (const task of day.items) {
      if (task.done) late.delete(key(task));
      else if (!planned.has(key(task))) late.set(key(task), task);
    }
  }
  return {
    heading: daysLeft === null ? `Welcome back to ${title}`
      : daysLeft === 0 ? `${title} is today`
      : daysLeft === 1 ? `${title} is tomorrow`
      : `${daysLeft} days until ${title}`,
    hasPlan: days.length > 0,
    today: days.filter((day) => day.date === today).flatMap((day) => day.items),
    late: [...late.values()],
    canRefit: late.size > 0 && daysLeft !== 0,
  };
}

/** The coach is only shown the days ahead, so the message names the tasks. */
export function refitRequest(late: readonly PlanTask[]): string {
  return `I didn’t finish these from earlier in my plan. Fit them into the days I have left, or tell me which to skip:\n${
    late.slice(0, REFIT_LIMIT).map((task) => `- ${task.text.trim()}`).join("\n")}`;
}
