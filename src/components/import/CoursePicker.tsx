"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

import {
  COURSE_BATCH_SIZE, courseSearch, libraryDestination, matchingCourses, selectedCourses, type CourseSearch, type LibraryCourse,
} from "@/lib/course-setup";
import type { CanvasConnection, CanvasCourseOption } from "@/lib/types";

interface Props {
  courses: CanvasCourseOption[];
  connection: CanvasConnection;
  linkedCourse?: string;
  onImport: (canvasCourseIds: string[]) => void;
  onReload: () => void;
  onSelectionChange: () => void;
  busy: boolean;
  imported: Map<string, LibraryCourse>;
  notice: ReactNode;
}

function courseMeta(course: CanvasCourseOption): string {
  return [course.code, course.term_name, "Canvas #" + course.canvas_course_id].filter(Boolean).join(" · ");
}

export default function CoursePicker({
  courses, connection, onImport, onReload, onSelectionChange, busy, imported, linkedCourse, notice,
}: Props) {
  const [search, setSearch] = useState<CourseSearch>({ kind: "text", value: "" });
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [review, setReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  if (courses.length === 0) {
    return (
      <p role="status" className="m-0 rounded-lg border border-line-soft bg-rail px-3.5 py-3 text-[12.5px] leading-[1.65] text-ink2">
        We couldn’t find any active courses on this Canvas account. Check the school above or try again once your courses are published.{" "}
        <button type="button" onClick={onReload} className="font-semibold text-accent-ink underline">Refresh list</button>
      </p>
    );
  }

  const chosen = selectedCourses(courses, selected, imported);
  const atLimit = chosen.length >= COURSE_BATCH_SIZE;
  const terms = [...new Set(courses.map((c) => c.term_name).filter((text): text is string => !!text))];
  const reviewing = review && chosen.length > 0;
  const visible = reviewing ? courses.filter((course) => chosen.includes(course.canvas_course_id))
    : matchingCourses(courses, search, term);
  const linked = courses.find((course) => course.canvas_course_id === linkedCourse);
  if (linked && visible.includes(linked)) {
    visible.splice(visible.indexOf(linked), 1);
    visible.unshift(linked);
  }
  const selectableIds = visible.map((course) => course.canvas_course_id).filter((id) => !imported.has(id));
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));
  const totalSelected = new Set([...chosen, ...selectableIds]).size;
  const filtered = search.kind !== "text" || !!(search.value.trim() || term);
  const hidden = chosen.filter((id) => !selectableIds.includes(id)).length;
  const available = courses.some((course) => !imported.has(course.canvas_course_id));

  function updateSelection(next: Set<string>) {
    setSelected(next);
    // A preflight check can remove the entire reviewed batch. A subsequent
    // new selection should stay on the list, with no stale retry notice.
    if (!reviewing || !next.size) setReview(false);
    onSelectionChange();
  }

  function toggle(id: string, box: HTMLInputElement) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else if (next.size < COURSE_BATCH_SIZE) next.add(id);
    // Removing an item in Review removes the focused checkbox too. Keep
    // keyboard users on the next course, or return them to the picker.
    if (reviewing && document.activeElement === box) {
      const row = box.closest("li");
      const adjacent = row?.nextElementSibling ?? row?.previousElementSibling;
      requestAnimationFrame(() => {
        const target = adjacent?.isConnected ? adjacent.querySelector("input") : heading.current;
        target?.focus();
      });
    }
    updateSelection(next);
  }

  function toggleAll() {
    const next = new Set(chosen);
    for (const id of selectableIds) {
      if (allSelected) next.delete(id);
      else next.add(id);
    }
    if (next.size <= COURSE_BATCH_SIZE) updateSelection(next);
  }

  function clearFilters() {
    setTerm("");
    setSearch({ kind: "text", value: "" });
    setReview(false);
  }

  function updateSearch(next: CourseSearch) {
    if (next.kind !== "text") setTerm("");
    setSearch(next);
  }

  function toggleReview() {
    setReview(!reviewing);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  const buttonLabel = busy ? "Starting…" : chosen.length > 0
    ? `${hidden ? "Review" : "Bring in"} ${chosen.length} course${chosen.length === 1 ? "" : "s"}`
    : "Select courses to bring in";

  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <div className="flex min-w-0 flex-col gap-[3px]">
        <h2 ref={heading} tabIndex={-1} className="scroll-mt-4 text-[15.5px] tracking-[-0.015em]">
          {reviewing ? "Review selected courses" : "Pick your courses"}
        </h2>
        <p className="m-0 text-[12.5px] text-ink2">
          {reviewing ? "Uncheck any course you want to leave out." : available
            ? `Choose up to ${COURSE_BATCH_SIZE} at a time. You can study while your materials load.`
            : "These course numbers are already in your library."}
        </p>
      </div>

      {linkedCourse && !linked ? (
        <p role="status" className="m-0 text-[13px] text-amber">
          That course isn’t on the active list for this school. Check your Canvas account or choose another course.
        </p>
      ) : null}
      {!reviewing ? (
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
          <input type="search" aria-label="Find a Canvas course" placeholder="Search or paste a Canvas link"
            autoComplete="off" spellCheck={false} disabled={busy}
            value={search.value} onChange={(event) => updateSearch(courseSearch(event.target.value, connection.base_url))}
            onPaste={(event) => {
              const next = courseSearch(event.clipboardData.getData("text/plain"), connection.base_url);
              if (next.kind === "text") return;
              event.preventDefault();
              updateSearch(next);
            }}
            className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 text-base focus:border-accent sm:text-[13px]" />
          {terms.length > 1 ? (
            <select aria-label="Filter by term" value={term} disabled={busy} onChange={(event) => {
              if (search.kind !== "text") setSearch({ kind: "text", value: "" });
              setTerm(event.target.value);
            }}
              className="min-w-0 rounded-lg border border-line bg-surface px-2 py-2 text-[13px] sm:max-w-[44%]">
              <option value="">All terms</option>
              {terms.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          ) : null}
        </div>
      ) : null}

      {!reviewing && <div className="flex flex-wrap items-center justify-between gap-x-3 text-[12.5px]">
        <span role="status" className="text-ink2">
          {visible.length} of {courses.length} {courses.length === 1 ? "course" : "courses"}
        </span>
        {search.kind === "text" && selectableIds.length > 0 && totalSelected <= COURSE_BATCH_SIZE ? (
          <button type="button" onClick={toggleAll} disabled={busy}
            className="min-h-8 font-semibold text-accent-ink hover:underline disabled:opacity-60">
            {filtered ? (allSelected ? "Clear results" : "Select results") : (allSelected ? "Clear all" : "Select all")}
          </button>
        ) : filtered ? (
          <button type="button" onClick={clearFilters} disabled={busy}
            className="min-h-8 font-semibold text-accent-ink hover:underline">Clear filters</button>
        ) : null}
      </div>}
      {visible.length === 0 ? (
        <p role="status" className="m-0 rounded-lg bg-rail px-3 py-2 text-[13px] text-ink2">
          {search.kind === "school" ? "That link is for a different school. Switch Canvas accounts or paste a link from this school."
            : search.kind === "invalid" ? "Paste one full Canvas link from the address bar of a course or assignment."
            : search.kind === "course" ? "Enter the full Canvas course number after # to find an active course on this account."
            : "No courses match. Try a different course code or term."}
        </p>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {visible.map((course) => {
          const id = course.canvas_course_id;
          const row = imported.get(id);
          const destination = row && libraryDestination(row, connection.id);
          const checked = chosen.includes(id);
          const disabled = busy || (atLimit && !checked);
          const label = (
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              {id === linkedCourse ? <span className="text-[11.5px] font-semibold text-accent-ink">From your Canvas link</span> : null}
              <span className="text-[13.5px] font-semibold wrap-anywhere">{course.name}</span>
              <span className="font-mono text-[10.5px] text-ink2 wrap-anywhere">{courseMeta(course)}</span>
            </span>
          );
          if (row) {
            return (
              <li key={id} className="flex flex-wrap items-center gap-3 rounded-[9px] border border-line-soft bg-rail px-4 py-3">
                {label}
                {destination ? (
                  <Link href={destination} className="text-[12px] font-semibold text-accent-ink underline">
                    {row.import_status === "failed" ? "Check materials" : row.import_status === "importing" ? "Importing · Open" : "Imported · Open"}
                  </Link>
                ) : (
                  <span className="w-full text-[12px] text-ink2">
                    This number is in your library under another or unverified Canvas connection.{" "}
                    <Link href="/app" className="font-semibold text-accent-ink underline">Check my library</Link>
                  </span>
                )}
              </li>
            );
          }
          return (
            <li key={id}>
              <label className={`flex w-full items-center gap-3 rounded-[9px] border px-4 py-3 text-left shadow-card ${
                checked ? "border-accent bg-accent-soft/40" : "border-line bg-surface hover:border-ink3"
              } ${disabled ? "opacity-60" : "cursor-pointer"}`}>
                <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => toggle(id, event.currentTarget)}
                  className="size-4 shrink-0 cursor-pointer accent-accent disabled:cursor-default" />
                {label}
              </label>
            </li>
          );
        })}
      </ul>

      {(available || !!notice) && (
        <div className="sticky bottom-0 flex flex-col gap-2 border-t border-line bg-surface py-3">
          {typeof notice === "string"
            ? <div role="status" className="rounded-lg bg-amber-soft px-3 py-2 text-[12.5px] leading-relaxed text-amber">{notice}</div>
            : notice}
          {chosen.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 text-[12px]">
              <span role="status" className="mr-auto text-ink2">
                {chosen.length} selected{atLimit ? " · Batch full" : ""}{hidden ? ` · ${hidden} hidden by filters` : ""}
              </span>
              {!hidden && <button type="button" disabled={busy} className="min-h-8 font-semibold text-accent-ink hover:underline"
                onClick={toggleReview}>{reviewing ? "Show courses" : "Review selection"}</button>}
              <button type="button" disabled={busy} className="min-h-8 text-ink2 underline"
                onClick={() => updateSelection(new Set())}>Clear selection</button>
            </div>
          )}
          {available && (
            <button type="button" disabled={busy || chosen.length === 0} onClick={hidden ? toggleReview : () => onImport(chosen)}
              className="button-primary min-h-10 w-full cursor-pointer text-[13px] disabled:cursor-default disabled:opacity-60">
              {buttonLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
