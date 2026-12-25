"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { FunctionError, invokeFunction } from "@/lib/functions";
import { ConfirmReplacement, fileChangeError, ReplacementProblem, ReplacePicker, useFileReplacement } from "./ReplaceFile";

const quiet = "min-h-11 cursor-pointer px-1 text-[13px] font-semibold text-ink2 hover:underline disabled:cursor-default disabled:opacity-60";
const primary = "button-primary min-h-11 cursor-pointer disabled:cursor-default disabled:opacity-60";

/** Replace or remove a file the student added, once Polya has read it. */
export default function ManageUpload({ courseId, sourceId, title, saved, onSave, onDone, onClose }: {
  courseId: string;
  sourceId: string;
  title: string;
  saved: boolean;
  onSave: () => void;
  /** The new copy is being read, or the file was removed. */
  onDone: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [removing, setRemoving] = useState(false);
  const [running, setRunning] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const replacement = useFileReplacement({ courseId, sourceId, onReplaced: finish });
  const busy = running || replacement.running || refreshing;

  function back() {
    if (!removing) return replacement.cancel();
    setRemoving(false);
    setError(null);
    requestAnimationFrame(() => removeButton.current?.focus());
  }

  async function remove() {
    setRunning(true);
    setError(null);
    try {
      await invokeFunction("polya-import", { action: "remove_source", course_id: courseId, source_id: sourceId, read: true });
      finish();
    } catch (err) {
      if (err instanceof FunctionError && err.status === 404) {
        // Another tab may already have changed it.
        setError("Polya couldn’t remove this file just now. Try again in a little while.");
        startRefresh(() => router.refresh());
      } else setError(fileChangeError(err));
      setRunning(false);
    }
  }

  function finish() {
    onDone();
    startRefresh(() => router.refresh());
  }

  return (
    <div role="group" aria-label={`Options for ${title}`}
      className="flex flex-col gap-2 pr-2 pb-3 pl-3 text-[13px] leading-relaxed text-ink2 sm:pl-16"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.preventDefault();
        if (removing || replacement.chosen) back();
        else onClose();
      }}>
      {removing ? (
        <>
          <p className="m-0 font-semibold text-ink wrap-anywhere">Remove “{title}”? This can’t be undone.</p>
          <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4">
            <li>Polya stops looking in it for new answers, and it leaves any exam you added it to.</li>
            <li>Passages you saved in it go too.</li>
            <li>Your chats, saved answers and practice stay. Citations to it still show how the cited part began, but can’t open the file.</li>
          </ul>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <button type="button" className={primary} disabled={busy} onClick={() => void remove()}>
              {busy ? "Removing…" : "Remove file"}
            </button>
            <button type="button" autoFocus className={quiet} disabled={busy} onClick={back}>Keep it</button>
          </div>
        </>
      ) : replacement.chosen ? (
        <ConfirmReplacement replacement={replacement} title={title} busy={busy} />
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" autoFocus aria-pressed={saved} className={quiet} onClick={onSave}>
            {saved ? "Remove from saved" : "Save"}
          </button>
          <ReplacePicker replacement={replacement} title={title} className={quiet} />
          <button ref={removeButton} type="button" className={quiet} onClick={() => { setError(null); setRemoving(true); }}>Remove</button>
        </div>
      )}
      <ReplacementProblem replacement={replacement} />
      {error ? <p role="alert" className="m-0 text-amber">{error}</p> : null}
    </div>
  );
}
