"use client";

import { CalendarDays } from "lucide-react";
import { useState } from "react";

import { localToday } from "@/lib/coach";
import { studyCalendar, studyEvents, type CalendarExam } from "@/lib/study-calendar";

export default function StudyCalendar({ courseId, exams }: { courseId: string; exams: CalendarExam[] }) {
  const [today, setToday] = useState<string | null>(null);
  const [includeTasks, setIncludeTasks] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!exams.some((exam) => exam.exam_date || exam.plan?.days.length)) return null;

  // Wait for the calendar options to open to use this device's local date.
  const events = today ? studyEvents(exams, today) : [];
  const hasStudyDays = events.some((event) => event.tasks.length > 0);

  function download() {
    const now = new Date();
    const day = localToday(now);
    setToday(day);
    setFailed(false);
    const upcoming = studyEvents(exams, day);
    if (!upcoming.length) return;

    try {
      const content = studyCalendar({ events: upcoming, includeTasks, courseId, origin: window.location.origin, now });
      const url = URL.createObjectURL(new Blob([content], { type: "text/calendar;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = hasStudyDays ? "polya-study-plan.ics" : "polya-exams.ics";
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch {
      setFailed(true);
    }
  }

  return (
    <details
      className="text-[12.5px]"
      onToggle={(event) => {
        if (event.currentTarget.open) setToday(localToday());
        else {
          setToday(null);
          setIncludeTasks(false);
          setFailed(false);
        }
      }}
    >
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-1.5 font-medium text-accent-ink hover:underline">
        <CalendarDays size={15} aria-hidden />
        Export to calendar
      </summary>
      {today && events.length > 0 ? (
        <div className="flex flex-col gap-2.5 pt-1 pb-3">
          <p className="m-0 leading-relaxed text-ink2">
            {events.length} upcoming all-day event{events.length === 1 ? "" : "s"} with exam titles and links back to Polya.
            {hasStudyDays ? " Includes study days with unfinished work." : ""} Changes in Polya won&apos;t update your calendar.
          </p>
          {hasStudyDays ? (
            <label className="flex cursor-pointer items-center gap-2 leading-relaxed">
              <input
                type="checkbox"
                className="accent-[var(--accent)]"
                checked={includeTasks}
                onChange={(event) => setIncludeTasks(event.target.checked)}
              />
              Include task details
            </label>
          ) : null}
          <button type="button" onClick={download} className="button-secondary h-9 cursor-pointer self-start text-[12px]">
            Download calendar (.ics)
          </button>
          {failed ? <p role="alert" className="m-0 text-danger">Couldn&apos;t download the file. Try again in another browser.</p> : null}
        </div>
      ) : today ? (
        <p className="m-0 pt-1 pb-3 text-ink2">No upcoming dates to export.</p>
      ) : null}
    </details>
  );
}
