"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { ACCEPT } from "@/components/import/MaterialUpload";
import StorageFullNotice from "@/components/import/StorageFullNotice";
import { AI_BUSY_POLYA_IMPORT_DETAIL } from "@/lib/ai-busy";
import { FunctionError, invokeFunction } from "@/lib/functions";
import { announceImportStarted } from "@/lib/import-events";
import { isFileProblem, prepareMaterial, storeMaterial } from "@/lib/material-store";
import { reviewMaterials, selectedMaterial, type SelectedMaterial } from "@/lib/material-upload";
import { isImageFile } from "@/lib/photos";
import type { StorageFull } from "@/lib/storage-full";
import { detectStorageFull } from "@/lib/storage-full-client";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { POLYA_ERROR_OFFLINE, POLYA_ERROR_SIGNED_OUT, userMessage } from "@/lib/user-message";

const quiet = "min-h-11 cursor-pointer px-1 text-[13px] font-semibold text-ink2 hover:underline disabled:cursor-default disabled:opacity-60";
const primary = "button-primary min-h-11 cursor-pointer disabled:cursor-default disabled:opacity-60";

// The page can be newer than what answers it for a few minutes after an update.
const isUnsupported = (err: unknown) => err instanceof FunctionError && err.message === "Unknown action";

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
  const [chosen, setChosen] = useState<SelectedMaterial | null>(null);
  const [running, setRunning] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState<StorageFull | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const busy = running || refreshing;

  function choose(files: File[]) {
    const [row] = reviewMaterials(files.slice(0, 1), isImageFile);
    if (!row) return;
    setStorageFull(null);
    if (selectedMaterial(row)) {
      setError(null);
      setChosen(row);
    } else setError(row.message ?? null);
  }

  function back() {
    const target = removing ? removeButton : picker;
    setRemoving(false);
    setChosen(null);
    setError(null);
    setStorageFull(null);
    requestAnimationFrame(() => target.current?.focus());
  }

  async function replace(row: SelectedMaterial) {
    let path = row.stored;
    let storing = false;
    setRunning(true);
    setError(null);
    setStorageFull(null);
    try {
      if (!path) {
        const db = createBrowserSupabaseClient();
        const { data: { user } } = await db.auth.getUser();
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
      finish();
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
        else explain(err);
      }
      setRunning(false);
    }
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
      } else explain(err);
      setRunning(false);
    }
  }

  function finish() {
    onDone();
    startRefresh(() => router.refresh());
  }

  function explain(err: unknown) {
    console.error("[polya] file change failed:", err);
    setError(!navigator.onLine ? POLYA_ERROR_OFFLINE
      : isUnsupported(err) ? "Polya couldn’t replace this file just now, so the old copy is still here. Try again in a little while."
      : err instanceof FunctionError && err.code === "busy" ? AI_BUSY_POLYA_IMPORT_DETAIL : userMessage(err));
  }

  return (
    <div role="group" aria-label={`Options for ${title}`}
      className="flex flex-col gap-2 pr-2 pb-3 pl-3 text-[13px] leading-relaxed text-ink2 sm:pl-16"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.preventDefault();
        if (removing || chosen) back();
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
      ) : chosen ? (
        <>
          <p className="m-0 font-semibold text-ink wrap-anywhere">Replace “{title}” with “{chosen.file.name}”?</p>
          <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4">
            <li>The old copy stays until Polya has read the new one. If Polya can’t read it, you keep the old one.</li>
            <li>After that the old copy is deleted, and so are the passages you saved in it.</li>
            <li>Exams that use this file keep using it.</li>
            <li>Your chats, saved answers and practice stay. Older citations will say the file changed, and still show how the cited part began.</li>
          </ul>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <button type="button" autoFocus className={primary} disabled={busy} onClick={() => void replace(chosen)}>
              {busy ? "Adding the new copy…" : "Replace file"}
            </button>
            <button type="button" className={quiet} disabled={busy} onClick={back}>Keep the old copy</button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" autoFocus aria-pressed={saved} className={quiet} onClick={onSave}>
            {saved ? "Remove from saved" : "Save"}
          </button>
          <label className="flex min-h-11 cursor-pointer items-center rounded-md px-1 text-[13px] font-semibold text-ink2 hover:underline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
            Replace
            <input ref={picker} type="file" accept={ACCEPT} className="sr-only" onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              choose(files);
            }} />
          </label>
          <button ref={removeButton} type="button" className={quiet} onClick={() => { setError(null); setRemoving(true); }}>Remove</button>
        </div>
      )}
      {storageFull ? <StorageFullNotice state={storageFull} /> : null}
      {error ? <p role="alert" className="m-0 text-amber">{error}</p> : null}
    </div>
  );
}
