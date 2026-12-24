"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CalendarDays, ChevronRight, MessagesSquare } from "lucide-react";

import CourseCard, { type CourseCardData } from "./CourseCard";
import StudyWeek from "./StudyWeek";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { localToday } from "@/lib/coach";
import {
  changeCoursePin, coursePinKey, courseShortcuts, visiblePins, type CourseActivity,
} from "@/lib/course-return";

const changed = "polya-course-pins";

function subscribe(update: () => void) {
  window.addEventListener(changed, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener("storage", update);
  };
}

function readPins(key: string | null) {
  try {
    return key ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function RecentWork({ courses, userId }: { courses: CourseCardData[]; userId: string }) {
  const [work, setWork] = useState<ReturnType<typeof courseShortcuts> | null>(null);
  const [weekOpen, setWeekOpen] = useState(false);
  const [dayVersion, setDayVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const now = new Date();
    const today = localToday(now);
    // Keep both views in sync when a late study session crosses midnight.
    const tomorrow = new Date(now);
    tomorrow.setHours(24, 0, 0, 0);
    function refreshDate() {
      if (localToday() !== today) {
        setWork(null);
        setDayVersion((n) => n + 1);
      }
    }
    const timer = window.setTimeout(refreshDate, tomorrow.getTime() - now.getTime() + 50);
    document.addEventListener("visibilitychange", refreshDate);
    // Use the student's local calendar day. One optional read covers the
    // whole library, with at most one thread and two exams per course.
    async function load() {
      const db = createBrowserSupabaseClient();
      const { data, error } = await db.from("polya_courses")
        .select("id,user_id,polya_conversations(id,course_id,user_id,exam_id,title,last_message_at),polya_exams(id,course_id,user_id,title,exam_date)")
        .eq("user_id", userId)
        .order("created_at", { ascending: false }).limit(courses.length)
        .eq("polya_conversations.user_id", userId)
        .is("polya_conversations.exam_id", null)
        .not("polya_conversations.last_message_at", "is", null)
        .order("last_message_at", { referencedTable: "polya_conversations", ascending: false })
        .limit(1, { referencedTable: "polya_conversations" })
        .eq("polya_exams.user_id", userId)
        .gte("polya_exams.exam_date", today)
        .order("exam_date", { referencedTable: "polya_exams", ascending: true })
        .limit(2, { referencedTable: "polya_exams" })
        .abortSignal(controller.signal);
      if (!controller.signal.aborted && !error && data) {
        setWork(courseShortcuts(data as CourseActivity[], userId, courses, today, now));
      }
    }
    // Optional shortcuts should never block opening, adding or deleting a course.
    void load().catch(() => {});
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshDate);
    };
  }, [courses, userId, dayVersion]);

  if (!work || (!work.recent && !work.exams.length)) return null;
  const { recent, exams } = work;
  const courseName = (id: string) => courses.find((course) => course.id === id)?.name;
  return (
    <section aria-label="Recent work and upcoming exams"
      className={`grid overflow-hidden rounded-[10px] border border-line bg-surface ${recent && exams.length ? "sm:grid-cols-[1.15fr_1fr]" : ""}`}>
      {recent && (
        <Link href={recent.href} prefetch={false}
          className="group flex min-w-0 items-center gap-3 bg-accent-soft/70 px-4 py-4 text-ink hover:bg-accent-soft hover:text-ink focus-visible:-outline-offset-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-accent-ink">
                <MessagesSquare aria-hidden size={15} /> Resume chat
              </span>
              <span className="text-[11.5px] text-ink2">{recent.when}</span>
            </div>
            <span className="line-clamp-2 text-[15px] leading-[1.4] font-[650] wrap-anywhere">{recent.title}</span>
            <span className="truncate text-[12px] text-ink2">{courseName(recent.courseId)}</span>
          </div>
          <ChevronRight size={17} aria-hidden className="shrink-0 text-accent-ink motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
        </Link>
      )}
      {exams.length > 0 && (
        <div className="flex min-w-0 flex-col justify-center gap-1 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <h2 className="text-[12px] font-semibold text-ink2">Upcoming exams</h2>
            <button type="button" aria-expanded={weekOpen} aria-controls="study-week"
              onClick={() => setWeekOpen(!weekOpen)}
              className="inline-flex min-h-8 cursor-pointer items-center gap-1 text-[12px] font-semibold text-accent-ink hover:underline">
              <CalendarDays size={14} aria-hidden /> {weekOpen ? "Hide week" : "Study week"}
            </button>
          </div>
          {exams.map((exam) => (
            <Link key={exam.href} href={exam.href} prefetch={false}
              className="flex min-h-10 items-center justify-between gap-2 border-b border-line-soft py-1 text-ink last:border-b-0 hover:text-accent-ink">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[13.5px] font-semibold">{exam.title}</span>
                <span className="truncate text-[11.5px] text-ink2">{courseName(exam.courseId)}</span>
              </span>
              <time dateTime={exam.date} className="shrink-0 text-[12px] font-medium text-accent-ink">{exam.when}</time>
            </Link>
          ))}
        </div>
      )}
      {!!exams.length && (
        <div id="study-week" hidden={!weekOpen} className="col-span-full border-t border-line px-4 py-3">
          {weekOpen && <StudyWeek courses={courses} userId={userId} nextExam={exams[0]} />}
        </div>
      )}
    </section>
  );
}

export default function CourseGrid({ courses, userId, handoff }: {
  courses: CourseCardData[];
  userId: string | null;
  handoff: boolean;
}) {
  const key = coursePinKey(userId);
  const raw = useSyncExternalStore(subscribe, () => readPins(key), () => null);
  const pins = visiblePins(raw, courses);
  const [notice, setNotice] = useState<{ message: string; failed?: boolean } | null>(null);
  const byId = new Map(courses.map((course) => [course.id, course]));
  const ordered = [...pins.flatMap((id) => byId.get(id) ?? []), ...courses.filter((course) => !pins.includes(course.id))];

  function pin(course: CourseCardData, on: boolean) {
    if (!key) return;
    try {
      if (!changeCoursePin(window.localStorage, key, courses, course.id, on)) return;
      window.dispatchEvent(new Event(changed));
      setNotice({ message: on ? `Pinned ${course.name} on this device.` : `Unpinned ${course.name}.` });
    } catch {
      setNotice({ message: "Couldn’t save pins. Check this browser’s storage and try again.", failed: true });
    }
  }

  return (
    <>
      {userId && !handoff && <RecentWork key={courses.map((course) => course.id).join(",")} userId={userId} courses={courses} />}
      <div role="status" className={notice?.failed ? "text-[13px] text-danger" : "sr-only"}>{notice?.message}</div>
      <div className="grid gap-3.5 sm:grid-cols-2">
        {ordered.map((course) => (
          <CourseCard key={course.id} course={course} pinned={pins.includes(course.id)}
            onPin={key ? (on) => pin(course, on) : undefined} />
        ))}
        <Link
          href="/app/connect"
          className={`flex min-h-12 items-center justify-center gap-2 rounded-[10px] border border-dashed border-line p-3 text-ink2 hover:border-ink3 hover:text-ink ${courses.length % 2 === 0 ? "sm:col-span-2" : ""}`}
        >
          <span aria-hidden className="text-[17px] leading-none font-medium">+</span>
          <span className="text-[12.5px] font-semibold">Add another course</span>
        </Link>
      </div>
    </>
  );
}
