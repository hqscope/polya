import { asPlan } from "../../supabase/functions/_shared/study-plan.ts";
import { localToday } from "./local-date.ts";
import { upcomingExam, type CourseShortcut, type OwnedExam } from "./course-return.ts";

export interface WeekEntry extends CourseShortcut {
  course: string;
  examToday: boolean;
  tasks: string[];
}

export interface StudyDay {
  date: string;
  weekday: string;
  label: string;
  entries: WeekEntry[];
  tasks: number;
  exams: number;
}

// Step by calendar dates, not elapsed hours. A local week can cross a clock change.
export function weekDays(now: Date): StudyDay[] {
  const date = new Date(now);
  date.setHours(12, 0, 0, 0);
  return Array.from({ length: 7 }, () => {
    const day: StudyDay = {
      date: localToday(date),
      weekday: date.toLocaleDateString("en-US", { weekday: "short" }),
      label: date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }),
      entries: [], tasks: 0, exams: 0,
    };
    date.setDate(date.getDate() + 1);
    return day;
  });
}

/** Only existing, incomplete plan items and real deadlines contribute to the workload. */
export function studyWeek(
  exams: readonly OwnedExam[], userId: string, courses: readonly { id: string; name: string }[], now: Date,
) {
  const roster = new Map(courses.map((course) => [course.id, course]));
  const days = weekDays(now);
  const seen = new Set<string>();
  for (const exam of exams) {
    const course = roster.get(exam.course_id);
    if (!course || seen.has(exam.id)) continue;
    const shortcut = upcomingExam(exam, userId, course.id, days[0].date, now);
    if (!shortcut) continue;
    seen.add(exam.id);
    const plan = asPlan(exam.plan);
    for (const day of days) {
      if (day.date > shortcut.date) break;
      const examToday = day.date === shortcut.date;
      const items = plan?.days.filter((d) => d.date === day.date).flatMap((d) => d.items) ?? [];
      const tasks = items.filter((item) => !item.done && item.text.trim()).map((item) => item.text.trim());
      if (!tasks.length && !examToday) continue;
      day.entries.push({ ...shortcut, course: course.name, examToday, tasks });
      day.exams += Number(examToday);
      day.tasks += tasks.length;
    }
  }
  return days;
}
