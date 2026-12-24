"use client";

import { ChevronRight, PencilLine } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { DRAFT_MAX_AGE, latestDraftShortcut, type DraftShortcut } from "@/lib/question-draft";

type Course = { id: string; name: string };

export default function ResumeDraft({ userId, courses, inCourse = false }: {
  userId: string; courses: Course[]; inCourse?: boolean;
}) {
  const [draft, setDraft] = useState<DraftShortcut | null>(null);

  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const current = latestDraftShortcut(userId, courses);
      setDraft(current);
      if (current) timer = window.setTimeout(refresh, Math.max(0, current.at + DRAFT_MAX_AGE - Date.now()));
    }
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [userId, courses]);

  const course = courses.find((course) => course.id === draft?.courseId);
  if (!draft || !course) return null;
  const expires = new Date(draft.at + DRAFT_MAX_AGE);

  return (
    <Link href={draft.href} prefetch={false} onClick={(event) => {
      // A sleeping tab can delay expiry. Never silently switch the link
      // to a different destination or open a question that has disappeared.
      const current = latestDraftShortcut(userId, courses);
      if (current?.href !== draft.href || current.at !== draft.at) {
        event.preventDefault();
        setDraft(current);
      }
    }} className="group flex min-h-12 items-center gap-3 rounded-[10px] border border-line bg-surface px-3.5 py-2.5 text-ink hover:border-accent hover:text-ink">
      <PencilLine size={16} aria-hidden className="shrink-0 text-accent-ink" />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-[13px] font-semibold text-accent-ink">Resume draft</span>
        <span className={inCourse ? "sr-only" : "truncate text-[13px] font-medium"}>{course.name}</span>
        <span className="text-[12px] text-ink2 sm:ml-auto">
          {draft.label} · In this tab until{" "}
          <time dateTime={expires.toISOString()}>{expires.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
        </span>
      </span>
      <ChevronRight aria-hidden size={16} className="shrink-0 text-ink2 group-hover:text-accent-ink" />
    </Link>
  );
}
