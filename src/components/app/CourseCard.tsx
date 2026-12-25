"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Files, MessagesSquare, Pin } from "lucide-react";

import { invokeFunction } from "@/lib/functions";
import type { Readiness } from "@/lib/course-readiness";
import CourseReadiness from "./CourseReadiness";

export interface CourseCardData {
  id: string;
  name: string;
  meta: string;
  modeLabel: string | null;
  readiness: Readiness | null;
}

const sections = [
  { label: "Chat", suffix: "", Icon: MessagesSquare },
  { label: "Study", suffix: "/study", Icon: BookOpen },
  { label: "Materials", suffix: "/materials", Icon: Files },
];

export default function CourseCard({ course, pinned, onPin }: {
  course: CourseCardData;
  pinned: boolean;
  onPin?: (pin: boolean) => void;
}) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close the menu on outside click or Escape.
  useEffect(() => {
    // While a delete runs the menu stays, so a failure message has somewhere to show.
    if (!menuOpen || deleting) return;
    function onDown(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) closeMenu();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") closeMenu();
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, deleting]);

  function closeMenu() {
    setMenuOpen(false);
    setConfirming(false);
    setError(null);
  }

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      await invokeFunction("polya-import", {
        action: "delete_course",
        course_id: course.id,
      });
      router.refresh();
    } catch {
      setDeleting(false);
      setError("Couldn't remove that course. Try again.");
    }
  }

  return (
    <div ref={wrapRef} className="@container relative flex min-w-0 flex-col rounded-[10px] border border-line bg-surface shadow-card hover:border-ink3">
      <Link
        href={`/app/courses/${course.id}`}
        prefetch={false}
        aria-hidden={deleting}
        tabIndex={deleting ? -1 : undefined}
        className={`flex flex-1 flex-col gap-2 rounded-[10px] px-4 pt-4 pb-1 text-ink hover:text-accent-ink ${
          deleting ? "pointer-events-none opacity-50" : ""
        }`}
      >
        <span className="pr-[68px] font-mono text-[10.5px] text-ink3 wrap-anywhere">{course.meta}</span>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="text-[15.5px] tracking-[-0.015em] wrap-anywhere">{course.name}</h2>
          {course.modeLabel ? (
            <span className="rounded bg-accent-soft px-[7px] py-0.5 text-[10px] font-[650] uppercase tracking-[0.07em] text-accent-ink">
              {course.modeLabel}
            </span>
          ) : null}
        </div>
      </Link>

      <div className="px-4 pb-1" inert={deleting}>
        <CourseReadiness courseId={course.id} courseName={course.name} counts={course.readiness} />
      </div>

      <nav aria-label={`Open in ${course.name}`} inert={deleting}
        className="mx-3 flex flex-wrap items-center justify-between gap-x-1 border-t border-line-soft">
        {sections.map(({ label, suffix, Icon }) => (
          <Link key={label} href={`/app/courses/${course.id}${suffix}`} prefetch={false}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-[12px] font-semibold text-ink2 hover:text-accent-ink">
            <Icon className="hidden @min-[246px]:inline" size={14} aria-hidden />{label}
          </Link>
        ))}
      </nav>

      {onPin && (
        <button type="button" aria-label={`Pin ${course.name}`} aria-pressed={pinned} disabled={deleting}
          title={pinned ? "Unpin course" : "Pin course on this device"}
          onClick={() => onPin(!pinned)}
          className={`absolute top-1 right-10 flex size-9 cursor-pointer items-center justify-center rounded-lg hover:bg-line-soft ${pinned ? "text-accent-ink" : "text-ink2"}`}>
          <Pin aria-hidden size={15} fill={pinned ? "currentColor" : "none"} />
        </button>
      )}
      <button
        type="button"
        aria-label={`Course options for ${course.name}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={deleting}
        onClick={() => (menuOpen ? closeMenu() : setMenuOpen(true))}
        className="absolute right-1 top-1 flex size-9 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-line-soft hover:text-ink disabled:opacity-50"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="8" cy="3" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="8" cy="13" r="1.4" />
        </svg>
      </button>

      {menuOpen ? (
        <div
          role="menu"
          className="absolute right-2 top-9 z-10 w-52 rounded-[9px] border border-line bg-surface p-1.5 shadow-card"
        >
          {confirming ? (
            <div className="flex flex-col gap-2 p-1.5">
              <p className="text-[12px] leading-[1.4] text-ink2">
                Remove <span className="font-semibold text-ink wrap-anywhere">{course.name}</span>{" "}
                and everything imported for it?
              </p>
              {error ? (
                <p className="text-[11.5px] text-danger">{error}</p>
              ) : null}
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="flex-1 cursor-pointer rounded-md bg-danger px-2 py-1.5 text-[12px] font-semibold text-bg hover:opacity-90 disabled:opacity-60"
                >
                  {deleting ? "Removing…" : "Delete"}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setConfirming(false);
                    setError(null);
                  }}
                  className="cursor-pointer rounded-md border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink2 hover:bg-line-soft"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              role="menuitem"
              onClick={() => setConfirming(true)}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] font-medium text-danger hover:bg-line-soft"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M2.5 4h11M6 4V2.5h4V4M12.5 4l-.6 9a1 1 0 0 1-1 .9H5.1a1 1 0 0 1-1-.9L3.5 4M6.5 7v4M9.5 7v4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Delete course
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
