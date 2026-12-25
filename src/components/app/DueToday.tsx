"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useSyncExternalStore } from "react";

import { localToday } from "@/lib/coach";
import { upcomingExams, type DueRow } from "@/lib/due-today";

const never = () => () => {};

interface Props {
  rows: DueRow[];
  courses: { id: string; name: string }[];
  /** The furthest-ahead date anywhere, used until the browser gives the student's own, so a past exam never flashes up. */
  latestDate: string;
}

export default function DueToday({ rows: loaded, courses, latestDate }: Props) {
  const today = useSyncExternalStore(never, () => localToday(), () => latestDate);
  const rows = upcomingExams(loaded, today);
  if (rows.length === 0) return null;
  const names = new Map(courses.map((course) => [course.id, course.name]));
  return (
    <section aria-labelledby="due-today" className="flex flex-col gap-2">
      <h2 id="due-today" className="text-[15.5px]">Due today</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((row) => (
          <li key={row.examId}>
            <Link href={row.href} prefetch={false}
              className="flex min-h-12 items-center gap-3 rounded-[10px] border border-line bg-surface px-3.5 py-2.5 text-ink shadow-card hover:border-accent hover:text-ink">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold">{names.get(row.courseId)}</span>
                <span className="block text-[12.5px] text-ink2 wrap-anywhere">
                  {row.examTitle} · {row.due} missed {row.due === 1 ? "question" : "questions"}
                </span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-semibold text-accent-ink">
                {row.first < row.due ? `Start with ${row.first}` : "Start"}
                <ChevronRight size={14} aria-hidden />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
