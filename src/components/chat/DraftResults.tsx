"use client";

import { ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { courseMatches, courseWords } from "@/lib/course-search";
import { courseDrafts, DRAFT_MAX_AGE, type CourseDraft } from "@/lib/question-draft";

interface Props {
  courseId: string;
  userId: string;
  text: string;
  onResume: (draft: CourseDraft) => string | null;
  onDismiss: () => void;
}

// Mounted only while the student has the Drafts view open in this browser tab.
export default function DraftResults({ courseId, userId, text, onResume, onDismiss }: Props) {
  const [rows, setRows] = useState(() => courseDrafts(userId, courseId));
  const [error, setError] = useState<string | null>(null);
  const expiry = rows.length ? Math.min(...rows.map((row) => row.at)) + DRAFT_MAX_AGE : null;
  useEffect(() => {
    const refresh = () => setRows(courseDrafts(userId, courseId));
    const timer = expiry === null ? undefined : window.setTimeout(refresh, Math.max(0, expiry - Date.now()));
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [userId, courseId, expiry]);

  function resume(row: CourseDraft) {
    const fresh = courseDrafts(userId, courseId);
    const target = fresh.find((item) => item.key === row.key);
    if (!target || target.text !== row.text) {
      setRows(fresh);
      setError("That draft changed or expired. Check the updated list.");
      return;
    }
    const reason = onResume(target);
    if (reason) setError(reason);
    else onDismiss();
  }

  const words = courseWords(text);
  const matches = rows.filter((row) => courseMatches(words, row.text, row.label));
  return (
    <>
      <p className="mx-5 my-3 shrink-0 text-xs leading-relaxed text-ink2">
        This tab keeps up to 12 questions across courses for an hour after editing. Only the text is saved.
      </p>
      {error && <p role="alert" className="m-0 px-5 pb-2 text-[13px] text-amber">{error}</p>}
      <span role="status" className="sr-only">{matches.length} drafts</span>
      {matches.length === 0 ?
        <p className="m-0 px-5 pt-2 pb-7 text-sm text-ink2">
          {rows.length ? "No drafts match that search." : "No drafts for this course in this tab."}
        </p> :
        <ul aria-label="Drafts in this tab" className="m-0 list-none overflow-y-auto overscroll-contain px-3 pb-3">
          {matches.map((row) => (
            <li key={row.key}>
              <button type="button" onClick={() => resume(row)}
                className="group flex min-h-16 w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left hover:bg-rail focus-visible:bg-rail">
                <span className="min-w-0 flex-1">
                  <span className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-ink2">
                    <span className="font-medium text-accent-ink">{row.label}</span>
                    <time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
                  </span>
                  <span className="line-clamp-2 text-sm wrap-anywhere">{row.text}</span>
                </span>
                <span className="flex items-center gap-1 text-xs font-medium text-ink2 group-hover:text-ink">
                  Resume <ArrowRight size={14} aria-hidden />
                </span>
              </button>
            </li>
          ))}
        </ul>}
    </>
  );
}
