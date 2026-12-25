"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { AI_BUSY_POLYA_IMPORT_DETAIL } from "@/lib/ai-busy";
import { FunctionError, invokeFunction } from "@/lib/functions";
import { announceImportStarted } from "@/lib/import-events";
import type { UnreadAdvice } from "@/lib/unread-advice";
import { POLYA_ERROR_OFFLINE, userMessage } from "@/lib/user-message";
import { ConfirmReplacement, ReplacementProblem, ReplacePicker, useFileReplacement } from "./ReplaceFile";

const action = "min-h-10 cursor-pointer text-[13px] font-semibold text-accent-ink hover:underline disabled:cursor-default disabled:opacity-60";

/** Why one file couldn't be read, and what the student can do about it. */
export default function UnreadHelp({ courseId, sourceId, title, advice, replaceable, original, onDone }: {
  courseId: string;
  sourceId: string;
  title: string;
  advice: UnreadAdvice;
  /** The file a new copy would take the place of: this one, or the one this was meant to replace. */
  replaceable: { id: string; title: string } | null;
  /** The file this was a new copy of, which is still there. */
  original?: { title: string; ready: boolean };
  /** The file is leaving this list: read again, or removed. */
  onDone: () => void;
}) {
  const router = useRouter();
  const [running, setRunning] = useState<"retry" | "remove" | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const replacement = useFileReplacement({
    courseId, sourceId: replaceable?.id ?? sourceId,
    onReplaced: () => {
      onDone();
      startRefresh(() => router.refresh());
    },
  });
  const busy = running !== null || replacement.running || refreshing;
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);

  async function run(kind: "retry" | "remove") {
    setRunning(kind);
    setError(null);
    let changed = true;
    try {
      await invokeFunction("polya-import", {
        course_id: courseId,
        ...(kind === "retry" ? { action: "retry_failed", source_ids: [sourceId] } : { action: "remove_source", source_id: sourceId }),
      });
      if (kind === "retry") announceImportStarted();
      onDone();
    } catch (err) {
      // Another tab may already have retried or removed it.
      changed = err instanceof FunctionError && err.status === 404;
      console.error(`[polya] file ${kind} failed:`, err);
      setError(!navigator.onLine ? POLYA_ERROR_OFFLINE
        : err instanceof FunctionError && err.code === "busy" ? AI_BUSY_POLYA_IMPORT_DETAIL : userMessage(err));
    }
    setRunning(null);
    if (changed) startRefresh(() => router.refresh());
  }

  return (
    <div className="flex flex-col gap-0.5 pr-2 pb-2 pl-3 text-[12.5px] sm:pl-16">
      <p className="m-0 leading-normal text-ink2 wrap-anywhere">
        {advice.text}{!original ? null
          : original.ready ? ` “${original.title}” wasn’t replaced and still works.` : ` “${original.title}” still needs a copy Polya can read.`}
      </p>
      {replacement.chosen && replaceable ? (
        <ConfirmReplacement replacement={replacement} title={replaceable.title} unread={!original?.ready} busy={busy} />
      ) : confirming ? (
        <div role="group" aria-label={`Remove ${title}?`} className="flex flex-wrap items-center gap-x-4">
          <span className="text-ink2">Remove this file?</span>
          <button type="button" autoFocus className={action} disabled={busy} onClick={() => void run("remove")}>
            {running === "remove" ? "Removing…" : "Remove"}
          </button>
          <button type="button" className={`${action} text-ink2`} disabled={busy} onClick={() => {
            setConfirming(false);
            requestAnimationFrame(() => removeButton.current?.focus());
          }}>Keep it</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4">
          {advice.retry ? (
            <button type="button" className={action} aria-label={`Try again: ${title}`} disabled={busy} onClick={() => void run("retry")}>
              {running === "retry" ? "Starting…" : "Try again"}
            </button>
          ) : null}
          {replaceable ? <ReplacePicker replacement={replacement} title={replaceable.title} className={action} disabled={busy} /> : (
            <a href="#add-materials" aria-label={`Add another copy of ${title}`} className={`${action} inline-flex items-center`}>Add another copy</a>
          )}
          {advice.removable ? (
            <button ref={removeButton} type="button" aria-label={`Remove ${title}`} className={`${action} text-ink2`} disabled={busy}
              onClick={() => setConfirming(true)}>Remove</button>
          ) : null}
        </div>
      )}
      <ReplacementProblem replacement={replacement} />
      {error ? <p role="alert" className="m-0 text-amber">{error}</p> : null}
    </div>
  );
}
