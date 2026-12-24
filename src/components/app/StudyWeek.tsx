"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";

import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import type { CourseShortcut } from "@/lib/course-return";
import { studyWeek, weekDays, type StudyDay } from "@/lib/study-week";
import type { CourseCardData } from "./CourseCard";

const limit = 100;
const workload = (tasks: number, exams: number) => [
  tasks && `${tasks} task${tasks === 1 ? "" : "s"}`,
  exams && `${exams} exam${exams === 1 ? "" : "s"}`,
].filter(Boolean).join(" · ") || "No tasks or exams";

const warmup = "For a two-minute warm-up, recall one idea and check it against your notes.";

function Agenda({ days, nextExam }: { days: StudyDay[]; nextExam: CourseShortcut }) {
  const [selection, setSelection] = useState<string | null>(null);
  const day = days.find((d) => d.date === selection) ?? days.find((d) => d.entries.length) ?? days[0];
  const next = days.find((d) => d.date > day.date && d.entries.length);
  const tasks = days.reduce((sum, d) => sum + d.tasks, 0);
  const exams = days.reduce((sum, d) => sum + d.exams, 0);
  if (!tasks && !exams) {
    return (
      <p className="m-0 text-[13px] leading-relaxed text-ink2">
        No exams or unfinished tasks in the next seven days. {warmup}{" "}
        <Link href={nextExam.href} prefetch={false} className="font-semibold wrap-anywhere text-accent-ink hover:underline">
          Open {nextExam.title}
        </Link>
      </p>
    );
  }

  return (
    <>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="text-[13px]">Next seven days</h3>
        <span className="text-[12px] text-ink2">{workload(tasks, exams)}</span>
      </div>
      <div role="group" aria-label="Choose a study day" className="grid grid-cols-7 gap-1 sm:gap-2">
        {days.map((d, index) => {
          const active = day.date === d.date;
          const count = d.tasks + d.exams;
          return (
            <button key={d.date} type="button" aria-pressed={active} aria-current={index === 0 ? "date" : undefined}
              aria-label={`${index === 0 ? "Today, " : ""}${d.label}, ${workload(d.tasks, d.exams)}`}
              onClick={() => setSelection(d.date)}
              className={`flex min-w-0 cursor-pointer flex-col items-center rounded-lg py-1.5 tabular-nums motion-safe:transition-colors ${
                active ? "bg-accent text-on-accent" : "bg-rail text-ink2 hover:bg-accent-soft hover:text-accent-ink"
              }`}>
              <span className="text-[11px] font-semibold">{d.weekday}</span>
              <time dateTime={d.date} className="text-[15px] font-semibold">{Number(d.date.slice(-2))}</time>
              <span aria-hidden className={`mt-0.5 h-4 min-w-4 rounded-full px-1 text-[10.5px] leading-4 font-semibold ${
                !count ? "" : active ? "bg-surface text-accent-ink" : "bg-accent-soft text-accent-ink"
              }`}>{count > 99 ? "99+" : count || ""}</span>
            </button>
          );
        })}
      </div>
      <p aria-live="polite" aria-atomic="true" className="mt-3 mb-1 text-[12px] text-ink2">
        {day === days[0] ? "Today" : day.label} · {workload(day.tasks, day.exams)}
      </p>
      {day.entries.map((entry) => (
        <Link key={entry.href} href={entry.href} prefetch={false}
          className="group flex min-w-0 items-center gap-3 border-t border-line-soft py-2.5 text-ink last:pb-0 hover:text-accent-ink">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex flex-wrap items-baseline gap-x-1.5 text-[12px] leading-relaxed wrap-anywhere text-ink2">
              <span className="font-semibold">{entry.course}</span>
              <span>{entry.title}</span>
              {entry.examToday && <span className="font-semibold text-amber">Exam day</span>}
            </span>
            <span className="text-[13.5px] leading-relaxed font-semibold wrap-anywhere">
              {entry.tasks[0] ?? "Open exam"}
            </span>
            {!entry.tasks.length && <span className="text-[12px] leading-relaxed text-ink2">{warmup}</span>}
            {entry.tasks.length > 1 && (
              <span className="text-[12px] text-accent-ink">
                +{entry.tasks.length - 1} more {entry.tasks.length === 2 ? "task" : "tasks"} in the plan
              </span>
            )}
          </span>
          <ChevronRight size={16} aria-hidden className="shrink-0 text-accent-ink motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
        </Link>
      ))}
      {!day.entries.length && next && (
        <button type="button" className="min-h-9 cursor-pointer text-[13px] font-medium text-accent-ink hover:underline"
          onClick={() => setSelection(next.date)}>Next up · {next.label}</button>
      )}
    </>
  );
}

/** Loaded on demand. No message, practice question or solution data is requested. */
export default function StudyWeek({ courses, userId, nextExam }: {
  courses: CourseCardData[];
  userId: string;
  nextExam: CourseShortcut;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ days: StudyDay[]; limited: boolean } | "failed" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const now = new Date();
      const week = weekDays(now);
      const db = createBrowserSupabaseClient();
      const { data, error } = await db.from("polya_exams")
        .select("id,course_id,user_id,title,exam_date,plan")
        .eq("user_id", userId)
        .gte("exam_date", week[0].date)
        .or(`exam_date.lte.${week[6].date},plan.not.is.null`)
        .order("exam_date").order("id")
        .limit(limit + 1)
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error || !data) return setResult("failed");
      setResult({ days: studyWeek(data.slice(0, limit), userId, courses, now), limited: data.length > limit });
    }
    void load().catch(() => { if (!controller.signal.aborted) setResult("failed"); });
    return () => controller.abort();
  }, [courses, userId, attempt]);

  if (!result) return <p role="status" className="m-0 text-[13px] text-ink2">Loading your study week…</p>;
  if (result === "failed") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="m-0 text-[13px] text-ink2">Couldn’t load your study week.</p>
        <button type="button" className="button-secondary gap-1.5 text-[12px]"
          onClick={() => { setResult(null); setAttempt((n) => n + 1); }}>
          <RefreshCw aria-hidden size={14} /> Try again
        </button>
      </div>
    );
  }
  return (
    <>
      {result.limited && <p className="mb-2 text-[12px] text-ink2">Showing the first {limit} exams with a plan or a date this week.</p>}
      <Agenda days={result.days} nextExam={nextExam} />
    </>
  );
}
