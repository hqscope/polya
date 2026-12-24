"use client";

import { useRef, useState } from "react";

import ExamFilePicker from "@/components/study/ExamFilePicker";
import { addExamFiles, choicesSaved, chosenExamFiles, examFileOptions } from "@/lib/exam-files";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { POLYA_ERROR_GENERIC } from "@/lib/user-message";
import { FILE_KIND_LABEL, type CourseFile, type ExamFileMark } from "@/lib/study";

interface Props {
  examId: string;
  files: CourseFile[];
  marks: ExamFileMark[];
  onChange: (marks: ExamFileMark[]) => void;
}

export default function ExamFiles(props: Props) {
  return <ExamFileList key={props.examId} {...props} />;
}

function ExamFileList({ examId, files, marks, onChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [choices, setChoices] = useState<ExamFileMark[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const title = new Map(files.map((f) => [f.id, f.title]));
  const options = examFileOptions(files, marks);
  const selected = chosenExamFiles(options, choices);

  function close() {
    setAdding(false);
    setChoices([]);
    setError(null);
    requestAnimationFrame(() => addButton.current?.focus());
  }

  async function save(remove?: ExamFileMark) {
    if (active.current || (!remove && !selected.length)) return;
    active.current = true;
    setBusy(true);
    setError(null);
    try {
      const supabase = createBrowserSupabaseClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("signed out");
      if (remove) {
        const { data, error } = await supabase.from("polya_exam_sources").delete()
          .eq("exam_id", examId).eq("user_id", user.id).eq("source_id", remove.source_id)
          .eq("kind", remove.kind).select("source_id");
        if (error) throw error;
        if (!data?.length) {
          setError("That file changed elsewhere. Refresh this page to see its current role.");
          return;
        }
        onChange(marks.filter((mark) => mark.source_id !== remove.source_id));
        return;
      }

      const saved = await addExamFiles(supabase, user.id, examId, selected);
      onChange(saved);
      close();
      if (!choicesSaved(saved, selected)) {
        setError("Some files changed elsewhere. Check the roles shown here before continuing.");
      }
    } catch {
      setError(POLYA_ERROR_GENERIC);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return (
    <fieldset disabled={busy} aria-busy={busy} className="flex min-w-0 flex-col gap-2.5">
      <legend className="pb-2.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink3">
        Formula sheets &amp; past exams
      </legend>
      {marks.length > 0 ? (
        <ul className="m-0 flex list-none flex-col rounded-[9px] border border-line-soft bg-rail px-3 py-0.5">
          {marks.map((mark) => (
            <li key={mark.source_id} className="flex items-center justify-between gap-2.5 border-b border-line-soft py-2.5 last:border-b-0">
              <div className="min-w-0">
                <span className="block text-[11px] font-semibold text-ink2">{FILE_KIND_LABEL[mark.kind]}</span>
                <span className="text-[13px] [overflow-wrap:anywhere]">{title.get(mark.source_id) ?? "A removed file"}</span>
              </div>
              <button
                type="button"
                onClick={() => void save(mark)}
                className="min-h-9 shrink-0 cursor-pointer text-[12px] text-ink2 hover:text-ink"
                aria-label={`Unmark ${title.get(mark.source_id) ?? "file"}`}
              >
                Unmark
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {adding ? (
        <>
          {options.length ? <ExamFilePicker options={options} choices={selected} onChange={setChoices} focusSearch /> : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={!selected.length}
              className="button-secondary h-9 cursor-pointer text-[12.5px] disabled:opacity-50"
            >
              {busy ? "Saving…" : `Mark ${selected.length} ${selected.length === 1 ? "file" : "files"}`}
            </button>
            <button type="button" onClick={close} className="min-h-9 cursor-pointer px-2 text-[12.5px] text-ink2">
              Cancel
            </button>
          </div>
        </>
      ) : options.length ? (
        <button
          type="button"
          ref={addButton}
          onClick={() => { setError(null); setAdding(true); }}
          className="min-h-9 cursor-pointer self-start text-[12.5px] font-semibold text-accent-ink hover:underline"
        >
          + Mark files
        </button>
      ) : null}
      {!options.length ? (
        <span className="text-[12px] text-ink2">
          {marks.length ? "No more ready files to mark." : "No files are ready yet."} Add files on the Materials tab.
        </span>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
