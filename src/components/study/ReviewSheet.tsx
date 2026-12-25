"use client";

import { ChevronDown, Download, NotebookPen } from "lucide-react";
import { useRef, useState } from "react";

import PrintMissed from "@/components/study/PrintMissed";
import { downloadText } from "@/lib/download-text";
import type { MissedQuestion } from "@/lib/missed-questions";
import { buildReviewSheet, hasReviewNote, type ReviewNote } from "@/lib/review-sheet";

// The set/report owns these drafts so a detour to a skipped question or
// a practice retry doesn't erase them. Nothing goes to browser storage.
export function useReviewSheet() {
  const [notes, setNotes] = useState<ReadonlyMap<string, ReviewNote>>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const prompt = useRef<HTMLTextAreaElement>(null);

  function open(id: string) {
    if (!details.current) return;
    setSelected(id);
    details.current.open = true;
    details.current.scrollIntoView({ block: "start" });
    prompt.current?.focus();
  }

  return { notes, setNotes, selected, setSelected, details, prompt, open };
}

type Sheet = ReturnType<typeof useReviewSheet>;

export function ReviewNoteButton({ sheet, id }: { sheet: Sheet; id: string }) {
  return (
    <button type="button" onClick={() => sheet.open(id)}
      className="mt-2 inline-flex min-h-10 cursor-pointer items-center gap-1.5 text-[13px] font-medium text-accent-ink hover:underline">
      <NotebookPen size={15} aria-hidden />
      {hasReviewNote(sheet.notes.get(id)) ? "Edit my review note" : "Add a review note"}
    </button>
  );
}

interface Props {
  items: readonly (MissedQuestion & { topic: string | null })[];
  sheet: Sheet;
}

const field = "w-full min-w-0 rounded-lg border border-line bg-surface px-3 py-2 text-[14px] font-normal text-ink focus:border-accent focus:outline-accent";

export default function ReviewSheet({ items, sheet }: Props) {
  const { notes, selected, setSelected, details, prompt } = sheet;
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState(false);
  const current = items.find((item) => item.id === selected) ?? items[0];
  if (!current) return null;

  const note = notes.get(current.id) ?? { prompt: "", correction: "" };
  const { count, text } = buildReviewSheet(items.map(({ id }) => notes.get(id)));

  function edit(key: keyof ReviewNote, value: string) {
    setFailed(false);
    sheet.setNotes(new Map(notes).set(current.id, { ...note, [key]: value }));
  }

  function download() {
    setFailed(false);
    try {
      downloadText(text, "text/plain;charset=utf-8", "polya-review.txt");
    } catch {
      setFailed(true);
    }
  }

  return (
    <details ref={details} onToggle={(event) => { if (event.target === event.currentTarget) setOpened(event.currentTarget.open); }}
      className="group/sheet scroll-mt-3 rounded-[10px] border border-line bg-rail text-[13px]">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2.5 font-medium">
        <NotebookPen size={16} aria-hidden className="shrink-0 text-accent-ink" />
        <span className="flex-1">Make a review sheet</span>
        {count ? <span className="text-[12px] tabular-nums text-ink2">{count} of {items.length} started</span> : null}
        <ChevronDown size={15} aria-hidden className="shrink-0 text-ink2 group-open/sheet:rotate-180" />
      </summary>
      <div className="flex min-w-0 flex-col gap-3 px-4 pb-4">
        <p className="m-0 leading-relaxed text-ink2">
          Write in your own words. Leave out names and course text.
          Download your notes before you leave or reload, or they’ll disappear.
        </p>
        <label className="flex min-w-0 flex-col gap-1.5 font-medium">
          Missed question
          <select className={field} value={current.id} onChange={(event) => setSelected(event.target.value)}>
            {items.map(({ id, number, topic }) => (
              <option key={id} value={id}>
                {hasReviewNote(notes.get(id)) ? "✓ " : ""}Question {number}{topic ? ` · ${topic}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Ask myself
          <textarea ref={prompt} className={field} rows={2} maxLength={1000} autoComplete="off" spellCheck={false}
            placeholder="What clue tells me which method to use?"
            value={note.prompt} onChange={(event) => edit("prompt", event.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          What I’ll change next time
          <textarea className={field} rows={3} maxLength={2000} autoComplete="off" spellCheck={false}
            placeholder="Where did I go wrong? How can I check that step?"
            value={note.correction} onChange={(event) => edit("correction", event.target.value)} />
        </label>
        {text ? (
          <details className="group/preview">
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 font-medium text-accent-ink hover:underline">
              Preview download
              <ChevronDown size={14} aria-hidden className="group-open/preview:rotate-180" />
            </summary>
            <p className="mt-0 mb-2 text-ink2">Only your writing and the headings below go into the file.</p>
            <textarea className={field} aria-label="File preview" rows={9} readOnly autoComplete="off" spellCheck={false} value={text} />
            <button type="button" className="button-primary mt-2 cursor-pointer" onClick={download}>
              <Download size={15} aria-hidden /> Download .txt
            </button>
            {failed ? (
              <p role="alert" className="mt-2 mb-0 text-danger">Download failed. You can copy your notes from the preview.</p>
            ) : null}
          </details>
        ) : null}
        {opened ? <PrintMissed key={items.map((item) => item.id).join()} items={items} /> : null}
      </div>
    </details>
  );
}
