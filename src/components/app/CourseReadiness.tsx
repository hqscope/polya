"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ArrowUpRight, ChevronRight, RotateCw } from "lucide-react";
import type { Readiness } from "@/lib/course-readiness";

function introduction(counts: Readiness | null) {
  if (!counts) return ["What are you working on?", "We couldn’t check which files are ready. You can still ask a question."];
  if (counts.ready) return [
    "What are you working on?",
    counts.working
      ? `You can start with ${counts.ready === 1 ? "the file that’s" : `the ${counts.ready} files that are`} ready while the rest come in.`
      : `Pick a place to start, or ask about anything in your ${counts.ready === 1 ? "file" : `${counts.ready} files`}.`,
  ];
  if (counts.working) return [
    "Polya is reading your files",
    "This page updates when they’re ready. To start now, add a photo of the problem below.",
  ];
  if (counts.attention) return [
    "No files are ready yet",
    "Check which files Polya couldn’t read, or upload a copy with selectable text.",
  ];
  return [
    "What are you stuck on?",
    "Type the problem or add a photo of it below. Add your course files and Polya can answer from those too.",
  ];
}

export default function CourseReadiness({ courseId, courseName, counts, chat, keepDraft }: {
  courseId: string;
  courseName: string;
  counts: Readiness | null;
  chat?: boolean;
  keepDraft?: boolean;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [title, detail] = introduction(counts);
  const library = `/app/courses/${courseId}/materials`;
  const Icon = keepDraft ? ArrowUpRight : ChevronRight;
  const link = (suffix: string, label: string, color = "text-accent-ink") => (
    <Link href={library + suffix} prefetch={false} target={keepDraft ? "_blank" : undefined}
      rel={keepDraft ? "noopener noreferrer" : undefined}
      className={`inline-flex items-center gap-0.5 rounded-md font-semibold tabular-nums hover:underline underline-offset-2 ${color} ${
        chat ? "min-h-11 px-1 text-[13px]" : "min-h-10 text-[12px]"
      }`}>
      {label}{keepDraft && <span className="sr-only"> (opens in a new tab)</span>}
      <Icon size={14} aria-hidden />
    </Link>
  );

  return (
    <>
      {chat && (
        <>
          <h2 className="mt-3 text-[19px]">{title}</h2>
          <p className="mt-2.5 max-w-sm text-[13px] leading-[1.65] text-ink2">{detail}</p>
        </>
      )}
      {chat && counts?.ready && !counts.working && !counts.attention ? null : <div role="group" aria-label={`Files in ${courseName}`}
        className={`flex flex-wrap items-center gap-x-3 ${chat ? "mt-3 max-w-md justify-center" : ""}`}>
        {counts ? (
          <>
            {!chat && counts.ready > 0 && (
              <span className="inline-flex min-h-10 items-center text-[12px] text-ink2 tabular-nums">
                {counts.ready} {counts.ready === 1 ? "file" : "files"} ready
              </span>
            )}
            {counts.working > 0 && link("?status=working", `${counts.working} in progress`, "text-ink2")}
            {counts.attention > 0 && link("?status=attention",
              `${counts.attention} ${counts.attention === 1 ? "needs" : "need"} attention`, "text-amber")}
            {counts.ready + counts.working === 0 && link("#add-materials", "Add materials")}
          </>
        ) : (
          <>
            {chat ? link("", "Open materials") : <span className="text-[12px] text-ink2">Status unavailable</span>}
            <button type="button" disabled={refreshing} onClick={() => startRefresh(() => router.refresh())}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1 text-[12.5px] font-semibold text-accent-ink hover:underline disabled:opacity-60">
              <RotateCw size={13} aria-hidden />{refreshing ? "Checking…" : "Try again"}
            </button>
          </>
        )}
      </div>}
    </>
  );
}
