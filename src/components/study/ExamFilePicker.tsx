"use client";

import { useId, useRef, useState } from "react";

import { findExamFiles, setExamFileKind, type ExamFileOption } from "@/lib/exam-files";
import { FILE_KIND_LABEL, type ExamFileMark } from "@/lib/study";

const PAGE = 6;
const FIELD = "min-w-0 rounded-lg border border-line bg-surface px-2.5 py-2 text-[13px] text-ink outline-none focus:border-accent";

interface Props {
  options: ExamFileOption[];
  choices: ExamFileMark[];
  onChange: (choices: ExamFileMark[]) => void;
  focusSearch?: boolean;
}

export default function ExamFilePicker({ options, choices, onChange, focusSearch }: Props) {
  const id = useId();
  const reviewButton = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [review, setReview] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const selected = new Map(choices.map((mark) => [mark.source_id, mark.kind]));
  const sheets = choices.filter((mark) => mark.kind === "formula_sheet").length;
  const exams = choices.length - sheets;
  const matches = review ? options.filter((file) => selected.has(file.id)) : findExamFiles(options, query);

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p className="m-0 text-[12.5px] leading-[1.6] text-ink2">
        Choose a formula sheet for its notation or a past exam for its question style. File names suggest roles. You decide which to use.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="text-[12px] font-semibold text-ink2">
          {sheets} formula {sheets === 1 ? "sheet" : "sheets"} · {exams} past {exams === 1 ? "exam" : "exams"}
        </span>
        <button
          ref={reviewButton}
          type="button"
          disabled={!review && !choices.length}
          onClick={() => { setReview(!review); setLimit(PAGE); }}
          className="min-h-8 cursor-pointer text-[12.5px] font-semibold text-accent-ink hover:underline disabled:cursor-default disabled:text-ink3 disabled:no-underline"
        >
          {review ? "Back to files" : "Review selected"}
        </button>
      </div>
      {!review ? (
        <input
          type="search"
          autoFocus={focusSearch}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setLimit(PAGE); }}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
          className={FIELD}
          aria-label="Search ready course files"
          placeholder={`Search ${options.length} ready ${options.length === 1 ? "file" : "files"}`}
        />
      ) : null}
      {!matches.length ? (
        <p role="status" className="m-0 py-1 text-[12.5px] text-ink2">
          {review ? "No files selected. Go back to files to choose one." : "No ready files match. Try a shorter name."}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line-soft rounded-lg border border-line-soft bg-rail px-3 py-0">
          {matches.slice(0, limit).map((file, index) => {
            const kind = selected.get(file.id);
            const suggested = file.suggestion;
            const roleId = `${id}-role-${index}`;
            return (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5">
                <div className="min-w-0 flex-[1_1_170px]">
                  <span className="block text-[13px] font-medium [overflow-wrap:anywhere]">{file.title}</span>
                  {suggested && !kind ? (
                    <button
                      type="button"
                      onClick={() => {
                        document.getElementById(roleId)?.focus();
                        onChange(setExamFileKind(choices, file.id, suggested));
                      }}
                      aria-label={`Use ${file.title} as a ${FILE_KIND_LABEL[suggested].toLowerCase()}`}
                      className="min-h-8 cursor-pointer text-left text-[12px] font-semibold text-accent-ink hover:underline"
                    >
                      Use as {FILE_KIND_LABEL[suggested].toLowerCase()}
                    </button>
                  ) : null}
                </div>
                <select
                  id={roleId}
                  aria-label={`Role for ${file.title}`}
                  value={kind ?? ""}
                  onChange={(event) => {
                    if (review && !event.target.value) reviewButton.current?.focus();
                    onChange(setExamFileKind(choices, file.id, event.target.value));
                  }}
                  className={`${FIELD} max-w-full cursor-pointer ${kind ? "font-semibold text-accent-ink" : ""}`}
                >
                  <option value="">Skip</option>
                  <option value="formula_sheet">Formula sheet</option>
                  <option value="past_exam">Past exam</option>
                </select>
              </li>
            );
          })}
        </ul>
      )}
      {matches.length > limit ? (
        <button
          type="button"
          onClick={() => {
            setLimit(limit + PAGE);
            requestAnimationFrame(() => document.getElementById(`${id}-role-${limit}`)?.focus());
          }}
          className="min-h-9 cursor-pointer self-start text-[12.5px] font-semibold text-accent-ink hover:underline"
        >
          Show more files ({limit} of {matches.length})
        </button>
      ) : null}
    </div>
  );
}
