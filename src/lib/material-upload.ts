import type { SupabaseClient } from "@supabase/supabase-js";

import {
  cleanUploadTitle,
  MAX_UPLOAD_BYTES,
  UPLOAD_TOO_LARGE_MESSAGE,
  uploadSpecFor,
} from "../../supabase/functions/_shared/upload-checks.ts";
import { statusGroup } from "./materials.ts";
import { OLD_FORMAT } from "./office-zip.ts";

const kinds = new Map([
  ["pdf", "pdf"],
  ["txt", "transcript_txt"],
  ["json", "transcript_json"],
  ["vtt", "transcript_vtt"],
  ["srt", "transcript_srt"],
  ["docx", "document"],
  ["pptx", "document"],
]);

// Only the words of a Word or PowerPoint file are uploaded, so its pictures
// don't count against the upload limit.
export const MAX_OFFICE_BYTES = 200 * 1024 * 1024;

type FileInfo = Pick<File, "name" | "size" | "lastModified">;

export interface MaterialChoice<T extends FileInfo = File> {
  id: number;
  file: T;
  material: { title: string; kind: string; ext: string } | null;
  duplicate: boolean;
  included: boolean;
  message?: string;
  // What was left out of a Word or PowerPoint file's text.
  note?: string;
  // Present only between an accepted storage upload and a confirmed registration.
  stored?: string;
}

export type SelectedMaterial<T extends FileInfo = File> = MaterialChoice<T> & {
  material: NonNullable<MaterialChoice<T>["material"]>;
};

export function selectedMaterial<T extends FileInfo>(row: MaterialChoice<T>): row is SelectedMaterial<T> {
  return row.material !== null && row.included;
}

// A name, size and modification time are a hint, not proof of identical bytes.
// The student can include either or both. No file contents are read here.
export function reviewMaterials<T extends FileInfo>(files: readonly T[], isPhoto: (file: T) => boolean): MaterialChoice<T>[] {
  const seen = new Set<string>();
  return files.map((file, id) => {
    const row = { file, id, duplicate: false, included: false, material: null };
    const dot = file.name.lastIndexOf(".");
    const ext = dot < 0 ? "" : file.name.slice(dot + 1).toLowerCase();
    const kind = kinds.get(ext) ?? (isPhoto(file) ? "image" : null);
    const spec = uploadSpecFor(kind);
    if (ext === "doc" || ext === "ppt") return { ...row, message: OLD_FORMAT };
    if (!spec || !kind) return { ...row, message: "Choose a PDF, Word, PowerPoint, photo or transcript file." };
    if (file.size === 0) return { ...row, message: "This file is empty." };
    if (kind === "document" && file.size > MAX_OFFICE_BYTES) {
      return { ...row, message: "That file is over 200 MB. Split it, or save it as a PDF and add that." };
    }
    if (kind !== "image" && kind !== "document" && file.size > MAX_UPLOAD_BYTES) return { ...row, message: UPLOAD_TOO_LARGE_MESSAGE };

    const title = cleanUploadTitle(dot < 0 ? file.name : file.name.slice(0, dot));
    if (!title) return { ...row, message: "Give this file a name before adding it." };
    const key = JSON.stringify([file.name, file.size, file.lastModified]);
    const duplicate = seen.has(key);
    seen.add(key);
    return {
      id, file, duplicate, included: !duplicate,
      material: { title, kind, ext: spec.ext },
    };
  });
}

export function uploadNotice(files: readonly { title: string; status?: string; wait?: string | null }[]): string {
  const unread = files.filter(({ status }) => statusGroup(status ?? "") === "attention");
  if (unread.length) {
    const names = unread.map(({ title }) => `“${title}”`).join(", ");
    return `Polya couldn’t read ${names}. In Materials, choose Replace to use a clearer copy or a PDF with selectable text.`;
  }
  const one = files.length === 1;
  const what = one ? `“${files[0]!.title}”` : `${files.length} files`;
  if (files.every(({ status }) => status === "ready")) return one ? `${what} is ready.` : `Your ${what} are ready.`;
  const held = files.filter(({ wait }) => wait);
  if (held.length) {
    const which = one ? "it" : held.length === files.length ? "them" : "the rest";
    return `Added ${what}. Polya is busy right now and will read ${which} ${held[0]!.wait}.`;
  }
  return `Added ${what}. Polya is reading ${one ? "it" : "them"} now. When that’s done, you can ask about ${one ? "it" : "them"} here.`;
}

// Match the 30 × 1024² byte limit used by the document bucket. For photos
// the displayed size is always the original, before JPEG conversion.
export function uploadSize(bytes: number): string {
  const mb = bytes / 1_048_576;
  if (mb >= 1) return `${Number(mb.toFixed(1))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return bytes === 1 ? "1 byte" : `${bytes} bytes`;
}

/** The title of a file in this course with exactly these contents. One Polya couldn't read doesn't count. */
export async function copyInCourse(db: SupabaseClient, courseId: string, body: Blob): Promise<string | null> {
  const digest = await crypto.subtle.digest("SHA-256", await body.arrayBuffer());
  const sha = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const { data, error } = await db.from("polya_sources").select("title")
    .eq("course_id", courseId).eq("content_sha256", sha).neq("status", "failed").limit(1).maybeSingle();
  if (error) throw error;
  return data?.title ?? null;
}
