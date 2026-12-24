"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BookOpen, Library, MessagesSquare } from "lucide-react";

import ResumeDraft from "./ResumeDraft";
import { coursePickerPath, matchesSchool, type CourseHint } from "@/lib/course-handoff";
import { invokeFunction } from "@/lib/functions";
import type { CanvasConnection } from "@/lib/types";

interface Candidate {
  id: string;
  name: string;
  connectionId: string | null;
}

const destinations = [
  { label: "Chat", suffix: "", Icon: MessagesSquare },
  { label: "Study", suffix: "/study", Icon: BookOpen },
  { label: "Materials", suffix: "/materials", Icon: Library },
];

// The course number alone isn't unique across schools. Verify the connection
// through the existing status call, never by requesting a URL from the link.
export default function CourseHandoff({ hint, candidate, userId }: {
  hint: CourseHint;
  candidate: Candidate | null;
  userId: string | null;
}) {
  const [checked, setChecked] = useState<"loading" | "match" | "other" | "unavailable">("loading");
  const [attempt, setAttempt] = useState(0);
  const connectionId = candidate?.connectionId;
  const { canvasHost, canvasCourseId } = hint;

  useEffect(() => {
    if (!connectionId) return;
    let active = true;
    invokeFunction<{ connections: CanvasConnection[] }>("polya-canvas", { action: "status" })
      .then(({ connections }) => {
        if (!active) return;
        const connection = connections.find((entry) => entry.id === connectionId && entry.status === "active");
        setChecked(!connection ? "unavailable" : matchesSchool(connection.base_url, { canvasHost, canvasCourseId }) ? "match" : "other");
      })
      .catch(() => {
        if (active) setChecked("unavailable");
      });
    return () => {
      active = false;
    };
  }, [connectionId, canvasHost, canvasCourseId, attempt]);

  return (
    <section aria-label="Course from Canvas" className="flex flex-col gap-3 rounded-[10px] border border-accent/20 bg-accent-soft/50 p-4 text-left">
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-[15px] wrap-anywhere">
          {candidate && checked === "match" ? candidate.name : "Continue from Canvas"}
        </h2>
        <Link href="/app" replace className="shrink-0 text-[12px] font-semibold">Dismiss</Link>
      </div>
      <span className="text-[12.5px] text-ink2 wrap-anywhere">{canvasHost} · Course {canvasCourseId}</span>
      {!candidate ? (
        <>
          <p className="m-0 text-[13px] text-ink2">This course isn’t in your library yet. Choose it in the course list to start studying.</p>
          <Link href={coursePickerPath(hint)} className="button-primary self-start">Find this course</Link>
        </>
      ) : checked === "match" ? (
        <>
          {userId && <ResumeDraft userId={userId} courses={[candidate]} inCourse />}
          <div className="flex flex-wrap gap-2">
            {destinations.map(({ label, suffix, Icon }) => (
              <Link key={label} href={`/app/courses/${candidate.id}${suffix}`}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13px] font-semibold hover:border-accent">
                <Icon size={15} aria-hidden />{label}
              </Link>
            ))}
          </div>
        </>
      ) : (
        <p role="status" className="m-0 text-[13px] text-ink2">
          {checked === "other"
            ? "That course number belongs to a different school in your library. Check your Canvas account or pick a course below."
            : candidate.connectionId && checked === "loading"
              ? "Checking the course and school…"
              : "We couldn’t verify which school this course belongs to. Pick a course below."}
          {connectionId && checked === "unavailable" ? (
            <button type="button" className="ml-1 font-semibold text-accent-ink underline" onClick={() => {
              setChecked("loading");
              setAttempt((previous) => previous + 1);
            }}>Check again</button>
          ) : null}
        </p>
      )}
    </section>
  );
}
