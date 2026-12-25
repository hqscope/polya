"use client";

import { useRef, useState } from "react";

import { ACCEPT } from "@/components/import/MaterialUpload";
import StorageFullNotice from "@/components/import/StorageFullNotice";
import { throwIfUnreachable } from "@/lib/auth-reach";
import { AI_BUSY_POLYA_IMPORT_DETAIL } from "@/lib/ai-busy";
import { FunctionError, invokeFunction } from "@/lib/functions";
import { announceImportStarted } from "@/lib/import-events";
import { isFileProblem, prepareMaterial, storeMaterial } from "@/lib/material-store";
import { reviewMaterials, selectedMaterial, type SelectedMaterial } from "@/lib/material-upload";
import { isImageFile } from "@/lib/photos";
import type { StorageFull } from "@/lib/storage-full";
import { detectStorageFull } from "@/lib/storage-full-client";
import { openDatabase } from "@/lib/supabase/lazy";
import { POLYA_ERROR_OFFLINE, POLYA_ERROR_SIGNED_OUT, userMessage } from "@/lib/user-message";

export const quiet = "min-h-11 cursor-pointer px-1 text-[13px] font-semibold text-ink2 hover:underline disabled:cursor-default disabled:opacity-60";
export const primary = "button-primary min-h-11 cursor-pointer disabled:cursor-default disabled:opacity-60";

// The page can be newer than what answers it for a few minutes after an update.
const isUnsupported = (err: unknown) => err instanceof FunctionError && err.message === "Unknown action";

export function fileChangeError(err: unknown): string {
  console.error("[polya] file change failed:", err);
  return !navigator.onLine ? POLYA_ERROR_OFFLINE
    : isUnsupported(err) ? "Polya couldn’t replace this file just now, so the old copy is still here. Try again in a little while."
    : err instanceof FunctionError && err.code === "busy" ? AI_BUSY_POLYA_IMPORT_DETAIL : userMessage(err);
}

/** Picks a new copy of one of the student's own files and sends it to take the old one's place. */
export function useFileReplacement({ courseId, sourceId, onReplaced }: {
  courseId: string;
  sourceId: string;
  /** The new copy is being read. */
  onReplaced: () => void;
}) {
  const [chosen, setChosen] = useState<SelectedMaterial | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState<StorageFull | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  function clear() {
    setError(null);
    setStorageFull(null);
  }

  function choose(files: File[]) {
    const [row] = reviewMaterials(files.slice(0, 1), isImageFile);
    if (!row) return;
    clear();
    if (selectedMaterial(row)) setChosen(row);
    else setError(row.message ?? null);
  }

  function cancel() {
    clear();
    setChosen(null);
    requestAnimationFrame(() => picker.current?.focus());
  }

  async function replace(row: SelectedMaterial) {
    let path = row.stored;
    let storing = false;
    setRunning(true);
    clear();
    try {
      if (!path) {
        const db = await openDatabase();
        const { data: { user }, error: unreachable } = await db.auth.getUser();
        throwIfUnreachable(unreachable);
        if (!user) throw new FunctionError(POLYA_ERROR_SIGNED_OUT, "signed_out", 401);
        const prepared = await prepareMaterial(row, user.is_anonymous ?? false);
        storing = true;
        path = await storeMaterial(db, user.id, row.material.ext, prepared);
        storing = false;
      }
      await invokeFunction("polya-import", {
        action: "replace_source", course_id: courseId, source_id: sourceId, storage_path: path,
        title: row.material.title, kind: row.material.kind,
      });
      announceImportStarted();
      setChosen(null);
      onReplaced();
    } catch (err) {
      if (isFileProblem(err)) {
        setChosen(null);
        setError(err.message);
      } else {
        // A refused copy is gone from storage. After a lost reply, the same copy is asked for again.
        const refused = err instanceof FunctionError && err.status >= 400 && err.status < 500 && !isUnsupported(err);
        setChosen({ ...row, stored: refused ? undefined : path });
        const full = await detectStorageFull(err, { always: storing });
        if (full) setStorageFull(full);
        else setError(fileChangeError(err));
      }
    }
    setRunning(false);
  }

  return { chosen, running, error, storageFull, picker, choose, cancel, replace };
}

type Replacement = ReturnType<typeof useFileReplacement>;

export function ReplacePicker({ replacement: { picker, choose }, title, className, disabled }: {
  replacement: Replacement;
  title: string;
  className: string;
  disabled?: boolean;
}) {
  return (
    <label className={`${className} flex items-center rounded-md focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent`}>
      Replace<span className="sr-only"> {title}</span>
      <input ref={picker} type="file" accept={ACCEPT} disabled={disabled} className="sr-only" onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        choose(files);
      }} />
    </label>
  );
}

export function ConfirmReplacement({ replacement: { chosen, running, cancel, replace }, title, unread, busy }: {
  replacement: Replacement;
  title: string;
  /** Polya never read the file being replaced. */
  unread?: boolean;
  busy: boolean;
}) {
  if (!chosen) return null;
  return (
    <>
      <p className="m-0 font-semibold text-ink wrap-anywhere">Replace “{title}” with “{chosen.file.name}”?</p>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4">
        {unread ? (
          <li>Once Polya has read the new copy, it takes this file’s place and this one is deleted.</li>
        ) : (
          <>
            <li>The old copy stays until Polya has read the new one. If Polya can’t read it, you keep the old one.</li>
            <li>After that the old copy is deleted, and so are the passages you saved in it.</li>
          </>
        )}
        <li>Exams that use this file keep using it.</li>
        {unread ? null : (
          <li>Your chats, saved answers and practice stay. Older citations will say the file changed, and still show how the cited part began.</li>
        )}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" autoFocus className={primary} disabled={busy} onClick={() => void replace(chosen)}>
          {running ? "Adding the new copy…" : "Replace file"}
        </button>
        <button type="button" className={quiet} disabled={busy} onClick={cancel}>Keep the old copy</button>
      </div>
    </>
  );
}

export function ReplacementProblem({ replacement: { error, storageFull } }: { replacement: Replacement }) {
  return (
    <>
      {storageFull ? <StorageFullNotice state={storageFull} /> : null}
      {error ? <p role="alert" className="m-0 text-amber">{error}</p> : null}
    </>
  );
}
