import type { SupabaseClient } from "@supabase/supabase-js";

import { PHOTOS_NEED_ACCOUNT_MESSAGE } from "../../supabase/functions/_shared/chat-images.ts";
import {
  IMAGE_TOO_LARGE_MESSAGE,
  MATERIAL_IMAGE_MAX_EDGE,
  MAX_IMAGE_UPLOAD_BYTES,
  UPLOAD_NOT_PDF_MESSAGE,
  looksLikePdf,
} from "../../supabase/functions/_shared/upload-checks.ts";
import type { SelectedMaterial } from "./material-upload.ts";
import { OfficeFileError } from "./office-zip.ts";
import { PhotoError, shrinkToJpeg } from "./photos.ts";

class NotReadableError extends Error {}

/** The file itself is the problem: sending the same one again won't help. */
export function isFileProblem(err: unknown): err is Error {
  return err instanceof PhotoError || err instanceof OfficeFileError || err instanceof NotReadableError;
}

/** What is stored for a chosen file: smaller photos, and only the words of a Word or PowerPoint file. */
export async function prepareMaterial({ file, material: { kind } }: SelectedMaterial, isAnonymous: boolean) {
  if (kind === "image") {
    if (isAnonymous) throw new PhotoError(PHOTOS_NEED_ACCOUNT_MESSAGE);
    const body = await shrinkToJpeg(file, MATERIAL_IMAGE_MAX_EDGE);
    if (body.size > MAX_IMAGE_UPLOAD_BYTES) throw new PhotoError(IMAGE_TOO_LARGE_MESSAGE);
    return { body, contentType: "image/jpeg" };
  }
  if (kind === "document") {
    const { leftOutNote, readOfficeFile } = await import("./office-text.ts");
    const text = await readOfficeFile(file);
    return {
      body: new Blob([JSON.stringify({ sections: text.sections })], { type: "application/json" }),
      contentType: "application/json",
      note: leftOutNote(text),
    };
  }
  if (kind !== "pdf") return { body: file, contentType: file.type || "text/plain" };
  if (!looksLikePdf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) throw new NotReadableError(UPLOAD_NOT_PDF_MESSAGE);
  return { body: file, contentType: "application/pdf" };
}

export async function storeMaterial(
  db: SupabaseClient, userId: string, ext: string, { body, contentType }: { body: Blob; contentType: string },
): Promise<string> {
  const path = `${userId}/uploads/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from("polya_documents").upload(path, body, { contentType });
  if (error) throw error;
  return path;
}
