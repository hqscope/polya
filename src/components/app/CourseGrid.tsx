"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { CalendarDays, ChevronRight, MessagesSquare } from "lucide-react";

import CourseCard, { type CourseCardData } from "./CourseCard";
import StudyWeek from "./StudyWeek";
import {
  changeCoursePin, coursePinKey, courseShortcuts, visiblePins, type CourseActivity,
} from "@/lib/course-return";
import type { HomeStep } from "@/lib/next-step";
import { storageSubscriber } from "@/lib/storage-events";
import { useToday } from "@/lib/use-today";

const changed = "polya-course-pins";

const subscribe = storageSubscriber(changed);

function readPins(key: string | null) {
  try {
    return key ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function RecentWork({ courses, userId, steps, activity, loadedAt, likelyDate }: {
  courses: CourseCardData[]; userId: string; steps: Record<string, HomeStep>;
} & Pick<Props, "activity" | "loadedAt" | "likelyDate">) {
  const [weekOpen, setWeekOpen] = useState(false);
  // Part of the first paint, so nothing moves under a finger. The browser then sets the student's own date.
  const today = useToday() ?? likelyDate;
  const { recent, exams } = useMemo(() => courseShortcuts(activity, userId, courses, today, new Date(loadedAt)),
    [activity, userId, courses, today, loadedAt]);
  if (!recent && !exams.length) return null;
  const step = steps[today];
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
            <span dir="auto" className="truncate text-left text-[12px] text-ink2">{courseName(recent.courseId)}</span>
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
          {exams.map((exam) => {
            const next = step && exam.href.endsWith(step.examId) ? step : null;
            return <Link key={exam.href} href={next?.href ?? exam.href} prefetch={false}
              className="flex min-h-10 items-center justify-between gap-2 border-b border-line-soft py-1 text-ink last:border-b-0 hover:text-accent-ink">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[13.5px] font-semibold">{exam.title}</span>
                <span dir="auto" className="truncate text-left text-[11.5px] text-ink2">{courseName(exam.courseId)}</span>
                {next ? <span className="text-[13px] font-semibold text-accent-ink wrap-anywhere">{next.title} →</span> : null}
              </span>
              <time dateTime={exam.date} className={`shrink-0 text-[12px] font-medium ${next ? "self-start pt-0.5 text-ink2" : "text-accent-ink"}`}>{exam.when}</time>
            </Link>;
          })}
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

interface Props {
  courses: CourseCardData[];
  /** The soonest exam's next step, by the date it is where the student is. */
  steps: Record<string, HomeStep>;
  userId: string | null;
  handoff: boolean;
  /** Each course's latest chat and next exams. */
  activity: CourseActivity[];
  /** When the page was made. */
  loadedAt: number;
  /** Today's date until the browser gives the student's own. */
  likelyDate: string;
}

export default function CourseGrid({ courses, userId, steps, handoff, activity, loadedAt, likelyDate }: Props) {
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
      {userId && !handoff && <RecentWork userId={userId} courses={courses} steps={steps}
        activity={activity} loadedAt={loadedAt} likelyDate={likelyDate} />}
      <div role="status" className={notice?.failed ? "text-[13px] text-danger" : "sr-only"}>{notice?.message}</div>
      <div className="grid gap-3.5 sm:grid-cols-2">
        {ordered.map((course) => (
          <CourseCard key={course.id} course={course} pinned={pins.includes(course.id)}
            onPin={key ? (on) => pin(course, on) : undefined} />
        ))}
      </div>
    </>
  );
}
