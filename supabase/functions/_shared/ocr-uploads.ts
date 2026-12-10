// Keeps one Files API upload of a large PDF across its OCR parse batches
// (table polya_source_ocr_files), so every batch after the first reads the
// document from the prompt cache instead of uploading it again (ocr.ts,
// ocrWholeDocument). Each batch runs in its own pump invocation, which is why
// the id lives in the database rather than in memory.
//
// Safety:
// - One row per source; the primary key is the lock. A worker whose insert is
//   ignored (another kept an upload first) gets `save` = false, and ocr.ts
//   deletes that worker's own upload after its batch, so a race can't leak a
//   file.
// - Rows are tied to the bytes' hash and an age limit below the upload's
//   one-hour expiry; anything else is released and uploaded again.
// - Releasing deletes the row first, then the upload. Whoever deletes the row
//   owns the file, and a failed file delete is logged and left to expire.
// - Every database error degrades to the old behaviour (one upload per batch,
//   deleted after it), so the import works before the migration is applied.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

import { deleteOcrUpload, OCR_UPLOAD_TTL_SECONDS, type WholeDocFileStore } from "./ocr.ts";

export const OCR_FILES_TABLE = "polya_source_ocr_files";

/** Reuse an upload only while it has at least this long left before it expires. */
const REUSE_MARGIN_SECONDS = 10 * 60;

type Row = { file_id: string; content_sha256: string; uploaded_at: string };

/** The store for one source's bytes (`sha` = polya_sources.content_sha256). */
export function ocrFileStore(
  client: SupabaseClient,
  source: { id: string; user_id: string },
  sha: string,
  now: () => number = Date.now,
): WholeDocFileStore {
  return {
    async load() {
      const { data, error } = await client
        .from(OCR_FILES_TABLE)
        .select("file_id, content_sha256, uploaded_at")
        .eq("source_id", source.id)
        .maybeSingle();
      if (error) {
        console.warn(`[polya-import] couldn't read the kept upload for ${source.id}:`, error.message);
        return null;
      }
      const row = data as Row | null;
      if (!row) return null;
      const ageSeconds = (now() - Date.parse(row.uploaded_at)) / 1000;
      const fresh = Number.isFinite(ageSeconds) && ageSeconds < OCR_UPLOAD_TTL_SECONDS - REUSE_MARGIN_SECONDS;
      if (row.content_sha256 === sha && fresh) return row.file_id;
      // Old bytes or close to expiry: release it (only if it's still the same upload).
      await releaseRows(() =>
        client.from(OCR_FILES_TABLE).delete().eq("source_id", source.id).eq("file_id", row.file_id).select("file_id")
      );
      return null;
    },
    async save(fileId) {
      const { data, error } = await client
        .from(OCR_FILES_TABLE)
        .upsert(
          { source_id: source.id, user_id: source.user_id, file_id: fileId, content_sha256: sha },
          { onConflict: "source_id", ignoreDuplicates: true },
        )
        .select("source_id");
      if (error) {
        console.warn(`[polya-import] couldn't keep the upload for ${source.id}:`, error.message);
        return false;
      }
      return (data ?? []).length > 0;
    },
    async replace(oldId, newId) {
      const { data, error } = await client
        .from(OCR_FILES_TABLE)
        .update({ file_id: newId, uploaded_at: new Date(now()).toISOString() })
        .eq("source_id", source.id)
        .eq("file_id", oldId)
        .select("source_id");
      if (error) {
        console.warn(`[polya-import] couldn't replace the kept upload for ${source.id}:`, error.message);
        return false;
      }
      return (data ?? []).length > 0;
    },
  };
}

/** Drops the kept uploads of these sources (finished, failed, or removed). Never throws. */
export async function releaseOcrFiles(client: SupabaseClient, sourceIds: readonly string[]): Promise<void> {
  if (sourceIds.length === 0) return;
  await releaseRows(() => client.from(OCR_FILES_TABLE).delete().in("source_id", [...sourceIds]).select("file_id"));
}

/** Drops the kept uploads of a course's sources, before the course is removed
 * (the row cascade would drop the ids but leave the uploads). Never throws. */
export async function releaseCourseOcrFiles(client: SupabaseClient, userId: string, courseId: string): Promise<void> {
  const { data, error } = await client
    .from(OCR_FILES_TABLE)
    .select("source_id, source:polya_sources!inner(course_id)")
    .eq("user_id", userId)
    .eq("source.course_id", courseId);
  if (error) {
    console.warn(`[polya-import] couldn't list kept uploads for course ${courseId}:`, error.message);
    return;
  }
  await releaseOcrFiles(client, ((data ?? []) as { source_id: string }[]).map((row) => row.source_id));
}

// Runs a row delete (returning the deleted file ids), then deletes those uploads.
async function releaseRows(
  run: () => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<void> {
  try {
    const { data, error } = await run();
    if (error) {
      console.warn("[polya-import] couldn't release kept uploads:", error.message);
      return;
    }
    for (const row of (data ?? []) as { file_id: string }[]) await deleteOcrUpload(row.file_id);
  } catch (err) {
    console.warn("[polya-import] couldn't release kept uploads:", err instanceof Error ? err.message : err);
  }
}
