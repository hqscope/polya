"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import StorageFullNotice from "@/components/import/StorageFullNotice";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { FunctionError, invokeFunction } from "@/lib/functions";
import type { StorageFull } from "@/lib/storage-full";
import { detectStorageFull } from "@/lib/storage-full-client";
import { POLYA_ERROR_SIGNED_OUT, userMessage } from "@/lib/user-message";
import { announceImportStarted } from "@/lib/import-events";
import { isImageFile, PhotoError, shrinkToJpeg } from "@/lib/photos";
import { OfficeFileError } from "@/lib/office-zip";
import { reviewMaterials, selectedMaterial, uploadNotice, uploadSize, type MaterialChoice } from "@/lib/material-upload";
import { PHOTOS_NEED_ACCOUNT_MESSAGE } from "../../../supabase/functions/_shared/chat-images.ts";
import {
  IMAGE_TOO_LARGE_MESSAGE,
  MATERIAL_IMAGE_MAX_EDGE,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_PAGES,
  UPLOAD_NOT_PDF_MESSAGE,
  looksLikePdf,
} from "../../../supabase/functions/_shared/upload-checks.ts";

interface Props {
  courseId: string;
  /** The course's files, so a new upload can show when it's ready. */
  files: readonly { id: string; status: string }[];
  /** Files Polya has read and can talk about in this course's study mode. */
  askable?: string[];
}

interface Added {
  id: string;
  title: string;
  kind: string;
  note?: string;
}

// Keep both the File references and any pending registration local to this
// course and tab. A receipt can be retried only by the same account.
interface Batch {
  rows: MaterialChoice[];
  owner?: string;
  retry?: boolean;
}

const ACCEPT = ".pdf,.docx,.pptx,.txt,.json,.vtt,.srt,image/*";

async function finishImport(courseId: string, added: Added[]) {
  let done = false;
  if (added.length === 1 && added[0]!.kind !== "pdf") {
    try {
      let guard = 20;
      while (!done && guard-- > 0) {
        const result = await invokeFunction<{ done: boolean }>("polya-import", {
          action: "process",
          course_id: courseId,
        });
        done = result.done;
      }
    } catch {
      // The background import continues if the foreground check fails.
    }
  }
  if (!done) announceImportStarted();
}

export default function MaterialUpload(props: Props) {
  return <CourseUpload key={props.courseId} {...props} />;
}

function CourseUpload({ courseId, files: library, askable = [] }: Props) {
  const router = useRouter();
  const active = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState<StorageFull | null>(null);
  const [latest, setLatest] = useState<Added[]>([]);

  function reset() {
    setStorageFull(null);
    setProblem(null);
    setLatest([]);
  }

  // The picker and review replace each other. Restore keyboard focus only
  // when the previous control disappeared and the student hasn't moved on.
  function restoreFocus() {
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        (heading.current ?? picker.current)?.focus({ preventScroll: true });
      }
    });
  }

  function choose(files: File[]) {
    if (!files.length || active.current) return;
    reset();
    const rows = reviewMaterials(files, isImageFile);
    if (rows.length === 1 && selectedMaterial(rows[0]!)) void upload({ rows });
    else {
      setBatch({ rows });
      restoreFocus();
    }
  }

  async function upload({ rows, owner }: Batch) {
    const accepted = rows.filter(selectedMaterial);
    if (!accepted.length || active.current) return;
    active.current = true;
    reset();
    setBusy("Preparing files…");
    setBatch(null);
    const pending = new Map<number, MaterialChoice>(accepted.map((row) => [row.id, row]));
    const added: Added[] = [];
    try {
      const supabase = createBrowserSupabaseClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new FunctionError(POLYA_ERROR_SIGNED_OUT, "signed_out", 401);
      if (owner && owner !== user.id) {
        pending.clear();
        setProblem("Your account changed. Open the right course and choose your files again.");
        return;
      }
      owner = user.id;

      for (const [i, row] of accepted.entries()) {
        const { file, material: { title, kind, ext } } = row;
        setBusy(accepted.length > 1 ? `Adding ${i + 1} of ${accepted.length}…` : "Adding…");
        let uploading = false;
        let path = row.stored;
        let left = row.note;
        try {
          if (path) {
            // A previous registration response may have been lost. Only the
            // exact object for this student in this course is a match.
            const { data, error } = await supabase.from("polya_sources").select("id")
              .eq("user_id", owner).eq("course_id", courseId).eq("storage_path", path).limit(1).maybeSingle();
            if (error) throw error;
            if (data) {
              pending.delete(row.id);
              added.push({ id: data.id, title, kind, note: left });
              continue;
            }
          } else {
            const photo = kind === "image";
            if (photo && user.is_anonymous) {
              pending.set(row.id, { ...row, material: null, included: false, message: PHOTOS_NEED_ACCOUNT_MESSAGE });
              continue;
            }
            if (kind === "pdf" && !looksLikePdf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) {
              pending.set(row.id, { ...row, material: null, included: false, message: UPLOAD_NOT_PDF_MESSAGE });
              continue;
            }
            let body: Blob = photo ? await shrinkToJpeg(file, MATERIAL_IMAGE_MAX_EDGE) : file;
            if (kind === "document") {
              const { leftOutNote, readOfficeFile } = await import("@/lib/office-text");
              const text = await readOfficeFile(file);
              left = leftOutNote(text);
              body = new Blob([JSON.stringify({ sections: text.sections })], { type: "application/json" });
            }
            if (photo && body.size > MAX_IMAGE_UPLOAD_BYTES) throw new PhotoError(IMAGE_TOO_LARGE_MESSAGE);
            const target = `${owner}/uploads/${crypto.randomUUID()}.${ext}`;
            uploading = true;
            const { error } = await supabase.storage.from("polya_documents").upload(target, body, {
              contentType: photo ? "image/jpeg" : kind === "pdf" ? "application/pdf" : body.type || "text/plain",
            });
            if (error) throw error;
            uploading = false;
            path = target;
          }

          const receipt = await invokeFunction<{ source_id: string }>("polya-import", {
            action: "add_upload", course_id: courseId, storage_path: path, title, kind,
          });
          if (!receipt.source_id) throw new Error("Missing receipt");
          pending.delete(row.id);
          added.push({ id: receipt.source_id, title, kind, note: left });
        } catch (err) {
          if (err instanceof PhotoError || err instanceof OfficeFileError) {
            pending.set(row.id, { ...row, material: null, included: false, message: err.message });
            continue;
          }
          pending.set(row.id, { ...row, stored: path, note: left, message: path ? "Uploaded. Retry to finish adding it." : "Upload interrupted." });
          const full = await detectStorageFull(err, { always: uploading });
          if (full) {
            setStorageFull(full);
            break;
          }
          if (err instanceof FunctionError && err.code === "busy") {
            setProblem("Polya is busy. Retry the remaining files in a little while.");
            break;
          }
          if (err instanceof FunctionError && err.status === 401) {
            setProblem(POLYA_ERROR_SIGNED_OUT);
            break;
          }
          if (err instanceof FunctionError && (err.status === 400 || err.status === 413)) {
            pending.set(row.id, { ...row, material: null, included: false, message: userMessage(err) });
            continue;
          }
          const message = path ? `Uploaded. ${userMessage(err)}` : userMessage(err);
          pending.set(row.id, { ...row, stored: path, note: left, message });
        }
      }
      if (added.length > 0) {
        await finishImport(courseId, added);
        setLatest(added);
        router.refresh();
      }
    } catch (err) {
      setProblem(userMessage(err));
    } finally {
      active.current = false;
      setBusy(null);
      if (pending.size) setBatch({ rows: [...pending.values()], owner, retry: true });
      restoreFocus();
    }
  }

  const selected = batch?.rows.filter(selectedMaterial) ?? [];
  const count = selected.length;
  const skipped = (batch?.rows.length ?? 0) - count;
  const status = new Map(library.map((file) => [file.id, file.status]));
  const note = latest.length ? uploadNotice(latest.map(({ id, title }) => ({ title, status: status.get(id) }))) : null;
  const bytes = selected.reduce((sum, row) => sum + row.file.size, 0);
  function edit(rows: MaterialChoice[]) {
    if (batch && !active.current) {
      setBatch(rows.length ? { ...batch, rows } : null);
      if (!rows.length) {
        reset();
        restoreFocus();
      }
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="text-[15.5px] tracking-[-0.015em]">Upload your own files</h2>
      <p className="m-0 text-[13px] leading-[1.65] text-ink2">
        PDFs, Word, PowerPoint, photos of notes or slides, or lecture transcripts.
      </p>

      {!busy && (!batch || count === 0) && (
        <label className={`${library.length ? "button-secondary" : "button-primary"} min-h-11 cursor-pointer self-start focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent`}>
          {batch ? "Choose other files" : "Choose files"}
          <input ref={picker} type="file" accept={ACCEPT} multiple className="sr-only" onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            choose(files);
          }} />
        </label>
      )}

      <p role="status" className="m-0 text-[12.5px] text-accent-ink empty:hidden [overflow-wrap:anywhere]">{busy ?? note}</p>
      {!busy && latest.map(({ id, title, note: left }) => (left || askable.includes(id)) && (
        <div key={id} className="flex min-w-0 flex-col items-start gap-1 text-[12.5px] text-ink2 [overflow-wrap:anywhere]">
          {left && <p className="m-0">{latest.length > 1 && <bdi className="font-medium text-ink">{title}: </bdi>}{left}</p>}
          {askable.includes(id) && (
            <Link href={`/app/courses/${courseId}?source=${id}`} prefetch={false} className="button-secondary min-h-11">
              {latest.length > 1 ? <>Ask about “{title}”</> : "Ask about this file"}
            </Link>
          )}
        </div>
      ))}
      {storageFull && <StorageFullNotice state={storageFull} />}
      {problem && <p role="alert" className="m-0 text-[13px] text-ink2">{problem}</p>}

      {batch && (
        <div className="min-w-0 rounded-[10px] border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-x-2 px-3 py-1">
            <h3 ref={heading} tabIndex={-1} className="text-[13.5px]">
              {batch.retry && count ? "Still to add" : "Review files"}
            </h3>
            <button type="button" onClick={() => edit([])} className="min-h-10 cursor-pointer text-[12px] text-ink2 hover:underline">
              Clear list
            </button>
          </div>
          <ul ref={list} className="m-0 max-h-72 list-none overflow-y-auto border-y border-line-soft p-0">
            {batch.rows.map((row, index) => (
              <li key={row.id} className="flex min-w-0 items-start gap-2 border-b border-line-soft px-3 py-1.5 last:border-0">
                <div className="min-w-0 flex-1 py-1 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere]">
                  <bdi className="block font-medium">{row.file.name}</bdi>
                  <span className="text-ink2">
                    {uploadSize(row.file.size)}
                    {row.material?.kind === "image" && " · Photo resized before upload"}
                    {row.material?.kind === "document" && " · Text only"}
                    {!row.included && " · Skipped"}
                    {row.included && !row.message && (batch.retry ? " · Waiting" : " · Selected")}
                  </span>
                  {row.message && <span className="block text-ink2">{row.message}</span>}
                  {row.duplicate && row.material && !batch.retry && (
                    <label className="mt-1 flex min-h-10 cursor-pointer items-center gap-2">
                      <input type="checkbox" className="size-4 shrink-0 accent-accent"
                        checked={row.included} onChange={() => edit(batch.rows.map((other) =>
                          other.id === row.id ? { ...other, included: !other.included } : other))} />
                      Include possible duplicate
                    </label>
                  )}
                </div>
                <button type="button" aria-label={`Remove ${row.file.name}`}
                  onClick={() => {
                    const buttons = list.current?.querySelectorAll("button");
                    (buttons?.[index + 1] ?? buttons?.[index - 1])?.focus({ preventScroll: true });
                    edit(batch.rows.filter((other) => other.id !== row.id));
                  }}
                  className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink2 hover:bg-rail hover:text-ink">
                  <X size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <span role="status" className="text-[12px] text-ink2">
              {count} selected · {uploadSize(bytes)}{selected.some((row) => row.material.kind === "image") && " before resizing"}
              {skipped > 0 && ` · ${skipped} skipped`}
            </span>
            {count > 0 && (
              <button type="button" onClick={() => void upload(batch)} className="button-primary min-h-11 cursor-pointer">
                {batch.retry ? "Retry" : "Add"} {count} {count === 1 ? "file" : "files"}
              </button>
            )}
          </div>
        </div>
      )}

      <details className="text-[12.5px] leading-[1.65] text-ink2">
        <summary className="min-h-8 cursor-pointer content-center self-start font-medium">File types and limits</summary>
        <p className="m-0">
          PDFs up to {uploadSize(MAX_UPLOAD_BYTES)} and {MAX_UPLOAD_PAGES} pages. Word and PowerPoint as .docx or .pptx: Polya
          reads the text but not the pictures or equations. Transcripts as .txt, .json, .vtt or .srt.
        </p>
      </details>
    </section>
  );
}
