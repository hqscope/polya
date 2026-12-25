"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type FormEvent } from "react";

import ExamFilePicker from "@/components/study/ExamFilePicker";
import { addExamFiles, choicesSaved, chosenExamFiles, examFileOptions } from "@/lib/exam-files";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { POLYA_ERROR_GENERIC } from "@/lib/user-message";
import type { CourseFile, ExamFileMark, ExamRow } from "@/lib/study";

const FIELD =
  "w-full rounded-lg border border-line bg-surface px-3 py-[9px] text-[13px] leading-relaxed shadow-card outline-none placeholder:text-ink3 focus:border-accent";

type Attempt = { examId: string; userId: string };

interface Props {
  courseId: string;
  /** Only files the student selects get marked on a new exam. */
  files: CourseFile[];
  /** Editing an existing exam instead of adding one. */
  exam?: ExamRow;
  onSaved?: (exam: ExamRow) => void;
  onCancel?: () => void;
}

// Add an exam to prepare for, or edit one: what it's called, when it is, what
// the instructor said it covers, and example questions in the course's style.
export default function ExamForm(props: Props) {
  return <ExamDraft key={`${props.courseId}:${props.exam?.id ?? "new"}`} {...props} />;
}

function ExamDraft({ courseId, files, exam, onSaved, onCancel }: Props) {
  const router = useRouter();
  const [title, setTitle] = useState(exam?.title ?? "");
  const [examDate, setExamDate] = useState(exam?.exam_date ?? "");
  const [scopeNote, setScopeNote] = useState(exam?.scope_note ?? "");
  const [examplesNote, setExamplesNote] = useState(exam?.examples_note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  const [choices, setChoices] = useState<ExamFileMark[]>([]);
  const attempted = useRef<Attempt | null>(null);
  const [created, setCreated] = useState<Attempt | null>(null);
  const [reviewNeeded, setReviewNeeded] = useState(false);
  const options = useMemo(() => exam ? [] : examFileOptions(files), [exam, files]);
  const selected = chosenExamFiles(options, choices);
  const suggested = options.filter((file) => file.suggestion).length;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (active.current || reviewNeeded || (created && !error)) return;
    if (!title.trim()) {
      setError("Give the exam a name, like “Final” or “Quiz 3”.");
      return;
    }
    active.current = true;
    setSaving(true);
    setError(null);
    let saved = created;
    try {
      const supabase = createBrowserSupabaseClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("signed out");
      const previous = attempted.current;
      if (previous && previous.userId !== user.id) {
        setError("Switch back to the account that added this exam to retry.");
        return;
      }
      const fields = {
        title: title.trim().slice(0, 120),
        exam_date: examDate || null,
        scope_note: scopeNote.trim() ? scopeNote.trim().slice(0, 20_000) : null,
        examples_note: examplesNote.trim() ? examplesNote.trim().slice(0, 40_000) : null,
      };

      if (exam) {
        const { data, error: updateError } = await supabase
          .from("polya_exams")
          .update(fields)
          .eq("id", exam.id)
          .eq("course_id", courseId)
          .eq("user_id", user.id)
          .select("id, course_id, title, exam_date, scope_note, examples_note")
          .single();
        if (updateError || !data) throw updateError ?? new Error("update failed");
        onSaved?.(data as ExamRow);
        return;
      }

      // A browser may lose the first response after the exam was inserted.
      // Look for this exact attempt, never an exam with a similar title.
      if (!saved && previous) {
        const { data, error: readError } = await supabase
          .from("polya_exams")
          .select("title, exam_date, scope_note, examples_note")
          .eq("id", previous.examId)
          .eq("user_id", user.id)
          .eq("course_id", courseId)
          .maybeSingle();
        if (readError) throw readError;
        if (data) {
          saved = previous;
          setCreated(saved);
          if (
            data.title !== fields.title || data.exam_date !== fields.exam_date ||
            data.scope_note !== fields.scope_note || data.examples_note !== fields.examples_note
          ) {
            setReviewNeeded(true);
            setError("An earlier version of your exam was saved. Open it to check the details and choose your files.");
            return;
          }
        }
      }
      if (!saved) {
        const attempt = previous ?? { examId: crypto.randomUUID(), userId: user.id };
        attempted.current = attempt;
        const { error: insertError } = await supabase.from("polya_exams")
          .insert({ ...fields, id: attempt.examId, user_id: user.id, course_id: courseId });
        if (insertError) throw insertError;
        saved = attempt;
        setCreated(saved);
      }
      if (selected.length > 0) {
        const marks = await addExamFiles(supabase, user.id, saved.examId, selected);
        if (!choicesSaved(marks, selected)) {
          setReviewNeeded(true);
          setError("Your exam is saved. Open it to review file roles that changed elsewhere.");
          return;
        }
      }
      router.push(`/app/courses/${courseId}/study/${saved.examId}`);
    } catch {
      setError(saved ? "Your exam is saved. We couldn’t confirm your files. Retry or open the exam to check them." : POLYA_ERROR_GENERIC);
    } finally {
      active.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3.5">
      <fieldset disabled={saving || Boolean(created)} className="flex min-w-0 flex-col gap-3.5">
        <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold">Exam</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              placeholder="Final, Quiz 3, Midterm 2…"
              className={FIELD}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold">Date</span>
            <input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} className={FIELD} />
          </label>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-semibold">What it covers</span>
          <span className="text-[12px] text-ink2">
            Paste your instructor&apos;s announcement or list the chapters. Optional, but it keeps practice on what
            matters.
          </span>
          <textarea
            value={scopeNote}
            onChange={(e) => setScopeNote(e.target.value)}
            rows={4}
            maxLength={20_000}
            placeholder="The final covers chapters 1–6: expectation, variance, indicators, Poisson…"
            className={`${FIELD} resize-y`}
          />
        </label>

        <details open={Boolean(exam?.examples_note)} className="rounded-[10px] border border-line bg-surface px-3.5 py-2.5">
          <summary className="cursor-pointer text-[13px] font-semibold">
            Example questions
            <span className="ml-2 inline-block text-[12px] font-medium text-ink2">Optional</span>
          </summary>
          <label className="mt-2.5 flex flex-col gap-1.5">
            <span className="text-[12px] text-ink2">
              Paste a few past quiz or homework questions so practice matches how your instructor asks.
            </span>
            <textarea
              value={examplesNote}
              onChange={(e) => setExamplesNote(e.target.value)}
              rows={4}
              maxLength={40_000}
              className={`${FIELD} resize-y`}
            />
          </label>
        </details>

        {options.length > 0 ? (
          <details className="rounded-[10px] border border-line bg-surface px-3.5 py-2.5">
            <summary className="cursor-pointer text-[13px] font-semibold">
              Formula sheets &amp; past exams
              <span className="ml-2 inline-block text-[12px] font-medium text-ink2">
                {selected.length ? `${selected.length} selected` : suggested ? `${suggested} suggested · Optional` : "Optional"}
              </span>
            </summary>
            <div className="mt-2.5">
              <ExamFilePicker options={options} choices={selected} onChange={setChoices} />
            </div>
          </details>
        ) : null}
      </fieldset>

      {error ? (
        <p role="alert" className="m-0 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2.5">
        {!reviewNeeded ? (
          <button type="submit" disabled={saving || Boolean(created && !error)} className="button-primary h-9 cursor-pointer disabled:opacity-60">
            {saving ? "Saving…" : exam ? "Save changes" : created ? (error ? "Retry files" : "Opening…") : "Add exam"}
          </button>
        ) : null}
        {created && !saving && error ? (
          <Link href={`/app/courses/${courseId}/study/${created.examId}`} className="text-[13px] font-semibold text-accent-ink hover:underline">
            Open exam
          </Link>
        ) : null}
        {onCancel ? (
          <button type="button" disabled={saving} onClick={onCancel} className="button-secondary h-9 cursor-pointer">
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
