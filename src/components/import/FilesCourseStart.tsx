"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { FunctionError, invokeFunction } from "@/lib/functions";
import { userMessage } from "@/lib/user-message";
import { MAX_COURSE_NAME_CHARS } from "../../../supabase/functions/_shared/upload-checks.ts";

// A course with no Canvas or website behind it: name it here, then add files
// on its Materials page.
export default function FilesCourseStart({ hasCourses, autoFocus }: { hasCourses: boolean; autoFocus?: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kept across retries, so a lost reply finds the same course again.
  const requestId = useRef<string | null>(null);
  const running = useRef(false);

  async function create() {
    if (running.current || !name.trim()) return;
    running.current = true;
    setBusy(true);
    setError(null);
    requestId.current ??= crypto.randomUUID();
    try {
      const result = await invokeFunction<{ course_id: string }>("polya-import", {
        action: "files_start", name: name.trim(), request_id: requestId.current,
      });
      if (!result.course_id) throw new FunctionError("We couldn’t confirm your course. Try again.", "internal", 500);
      router.push(`/app/courses/${result.course_id}/materials#add-materials`);
      // The course list beside the page was loaded before this course existed.
      router.refresh();
    } catch (err) {
      setError(userMessage(err));
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[15.5px]">Upload your own files</h2>
      <p className="m-0 text-[13px] leading-[1.65] text-ink2">
        Name the course, then add PDFs, Word or PowerPoint files, or photos of your notes.
        {hasCourses ? " To add files to a course you already have, open its Materials." : ""}
      </p>
      <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <label htmlFor="files-course-name" className="text-[12.5px] font-semibold">Course name</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input id="files-course-name" type="text" autoComplete="off" placeholder="Biology 1A"
            maxLength={MAX_COURSE_NAME_CHARS} value={name} readOnly={busy} autoFocus={autoFocus}
            aria-describedby={error ? "files-course-error" : undefined}
            onChange={(event) => setName(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-[14px] shadow-card outline-none placeholder:text-ink3 focus:border-accent" />
          <button type="submit" disabled={!name.trim()} aria-busy={busy} className="button-primary min-h-11 shrink-0 disabled:opacity-60 aria-busy:opacity-60">
            {busy ? "Creating your course…" : "Add files"}
          </button>
        </div>
      </form>
      {error ? <p id="files-course-error" role="alert" className="m-0 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">{error}</p> : null}
    </section>
  );
}
