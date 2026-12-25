"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";

import PlanTasks from "@/components/coach/PlanTasks";
import { todayByExam, type DueRow, type PlannedExam } from "@/lib/due-today";
import { tickTask } from "@/lib/tick-task";
import { useToday } from "@/lib/use-today";
import { userMessage } from "@/lib/user-message";

// Work already on screen once. Meeting it again means a saved copy of the page or a new day.
const shown = new WeakSet<object>();

interface Props {
  rows: DueRow[];
  planned: PlannedExam[];
  courses: { id: string; name: string }[];
  /** Used until the browser gives the student's own date: the furthest-ahead one anywhere, so a past exam never flashes up. */
  latestDate: string;
  /** Used until then for the plan, whose tasks hold their space unseen. */
  likelyDate: string;
}

export default function DueToday({ rows, planned, courses, latestDate, likelyDate }: Props) {
  const router = useRouter();
  const today = useToday();
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!today) return;
    if (shown.has(planned)) router.refresh();
    shown.add(planned);
  }, [planned, today, router]);

  const exams = todayByExam({ rows, planned, today: today ?? latestDate, planDay: today ?? likelyDate });
  if (exams.length === 0) return null;
  const names = new Map(courses.map((course) => [course.id, course.name]));

  function tick(examId: string, id: string, done: boolean) {
    setFailure(null);
    tickTask(examId, id, done, (value) => setTicks((current) => ({ ...current, [id]: value })))
      // Refreshing keeps the tick when the student leaves and comes back.
      .then(() => router.refresh(), (error) => setFailure(userMessage(error)));
  }

  return (
    <section aria-labelledby="today" className="flex flex-col gap-2">
      <h2 id="today" className="text-[15.5px]">Today</h2>
      <p role="alert" className={failure ? "m-0 text-[13px] text-danger" : "sr-only"}>{failure}</p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {exams.map(({ exam, tasks, review }) => (
          <li key={exam.examId} className="overflow-hidden rounded-[10px] border border-line bg-surface shadow-card">
            {tasks.length > 0 && (
              <div className="px-3.5 pt-2.5 pb-1">
                <Link href={exam.href} prefetch={false} className="block text-ink hover:text-accent-ink">
                  <span dir="auto" className="block truncate text-left text-[13.5px] font-semibold">{names.get(exam.courseId)}</span>
                  <span className="block text-[12.5px] text-ink2 wrap-anywhere">{exam.examTitle}</span>
                </Link>
                <div className={today ? undefined : "invisible"}>
                  <PlanTasks label={`Today’s plan for ${exam.examTitle}`}
                    tasks={tasks.map((task) => ({ ...task, done: ticks[task.id] ?? task.done }))}
                    onToggle={(id, done) => tick(exam.examId, id, done)} />
                </div>
              </div>
            )}
            {review && (
              <Link href={review.href} prefetch={false}
                className={`flex min-h-12 items-center gap-3 px-3.5 py-2.5 text-ink hover:bg-accent-soft hover:text-ink focus-visible:-outline-offset-2 ${tasks.length > 0 ? "border-t border-line-soft" : ""}`}>
                <span className="min-w-0 flex-1">
                  {tasks.length === 0 && <span dir="auto" className="block truncate text-left text-[13.5px] font-semibold">{names.get(exam.courseId)}</span>}
                  <span className="block text-[12.5px] text-ink2 wrap-anywhere">
                    {tasks.length === 0 && `${exam.examTitle} · `}{review.due} missed {review.due === 1 ? "question" : "questions"}
                    {tasks.length > 0 && " to try again"}
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-semibold text-accent-ink">
                  {review.first < review.due ? `Start with ${review.first}` : "Start"}
                  <ChevronRight size={14} aria-hidden />
                </span>
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
