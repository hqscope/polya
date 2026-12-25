// The last step of replacing a file: a copy that has been read in full takes
// the place of the old file, which keeps its id and so its exams and history.
// Every step can be repeated after a worker dies:
//
//   1. the old row is marked as having a new version staged beside its own
//      passages, and the copy's passages move there (replace-passages.ts)
//   2. in one write the old row becomes the new file, "embedding": the next
//      claim swaps the passages
//   3. the old stored copy goes, then the copy's own row
//
// Up to step 2 the old file is untouched, and a student can still remove it.
import { replacedId, replacementKey, SETTLED_STATUSES, UPLOAD_ORIGINS } from "./file-replacement.ts";
import type { SourceRow } from "./ingest.ts";
import {
  check,
  dropStaged,
  holdLease,
  MOVE_BATCH,
  PassageStoreError,
  STAGED,
  swapIn,
  updateSource,
} from "./replace-passages.ts";
import { service, STORAGE_BUCKET } from "./service.ts";

/** What a claimed copy whose passages are all written needs. */
export async function takePlace(source: SourceRow): Promise<string> {
  const oldId = replacedId(source)!;
  const { data: old, error } = await service
    .from("polya_sources")
    .select("storage_path, status")
    .eq("id", oldId)
    .eq("user_id", source.user_id)
    .eq("course_id", source.course_id)
    .in("origin", UPLOAD_ORIGINS)
    .maybeSingle();
  check("replaced file read", error);
  if (old?.storage_path === source.storage_path) return await finish(source, oldId);

  const total = source.chunks_embedded - STAGED;
  const left = await countStaged(source.id);
  if (!old) {
    // Removed meanwhile, along with any passages already moved to it.
    if (left < total) return await readAgain(source, { canvas_id: null });
    await updateSource(source, { canvas_id: null });
    return await swapIn(source);
  }
  if (!SETTLED_STATUSES.includes(old.status as string)) throw new PassageStoreError("file replacement", "the old file is being read");

  const moved = await countStaged(oldId);
  if (left + moved !== total) {
    if (moved > 0) await dropStaged(oldId);
    if (left < total) return await readAgain(source, {});
  }
  // Kept on the copy, so the old stored file is still known after step 2.
  await updateSource(source, { canvas_id: `${replacementKey(oldId)}:${old.storage_path ?? ""}` });
  await changeOld(source, oldId, old.storage_path as string | null, { chunks_embedded: STAGED });
  await movePassages(source, oldId);
  await holdLease(source);
  await changeOld(source, oldId, old.storage_path as string | null, {
    origin: source.origin,
    source_kind: source.source_kind,
    title: source.title,
    storage_path: source.storage_path,
    size_bytes: source.size_bytes,
    content_role: source.content_role,
    content_sha256: source.content_sha256,
    page_count: source.page_count,
    pages_parsed: source.pages_parsed,
    chunks_embedded: source.chunks_embedded,
    needs_refresh: false,
    status: "embedding",
    error: null,
    attempts: 0,
    next_attempt_at: null,
    // Held until this copy is gone, so the file can't be removed while its
    // copy could still bring it back.
    claimed_at: new Date().toISOString(),
  }, STAGED);
  return await finish(source, oldId);
}

async function finish(source: SourceRow, oldId: string): Promise<string> {
  const oldPath = source.canvas_id!.slice(replacementKey(oldId).length + 1);
  if (oldPath) await removeUnusedUpload(source.user_id, oldPath);
  const { error } = await service.from("polya_sources").delete().eq("id", source.id);
  check("copy removal", error);
  source.claimed_at = null; // nothing left to hold
  const { error: releaseError } = await service
    .from("polya_sources")
    .update({ claimed_at: null })
    .eq("id", oldId)
    .eq("status", "embedding");
  if (releaseError) console.warn("[polya-import] replaced file waits out its lease:", releaseError.message);
  return "ready";
}

async function readAgain(source: SourceRow, patch: Partial<SourceRow>): Promise<string> {
  await dropStaged(source.id);
  await updateSource(source, { ...patch, status: "queued", pages_parsed: 0, chunks_embedded: 0, content_sha256: null });
  return "queued";
}

/** Changes the old row only while it is still the file this copy started from. */
async function changeOld(
  source: SourceRow, oldId: string, path: string | null, patch: Record<string, unknown>, staged?: number,
): Promise<void> {
  let query = service
    .from("polya_sources")
    .update(patch)
    .eq("id", oldId)
    .eq("user_id", source.user_id)
    .in("status", SETTLED_STATUSES);
  query = path === null ? query.is("storage_path", null) : query.eq("storage_path", path);
  if (staged !== undefined) query = query.eq("chunks_embedded", staged);
  const { data, error } = await query.select("id");
  check("file replacement", error);
  if (!data?.length) throw new PassageStoreError("file replacement", "the old file changed");
}

// Methods first: the swap drops any that no passage of the file points to.
async function movePassages(source: SourceRow, oldId: string): Promise<void> {
  const { error: methodError } = await service.from("polya_procedures").update({ source_id: oldId }).eq("source_id", source.id);
  check("method move", methodError);
  while (true) {
    const { data, error } = await service
      .from("polya_content_units")
      .select("id, user_id, course_id, ordinal, content")
      .eq("source_id", source.id)
      .order("ordinal", { ascending: true })
      .limit(MOVE_BATCH);
    check("passage read", error);
    const rows = data ?? [];
    if (rows.length === 0) return;
    await holdLease(source);
    const { error: moveError } = await service
      .from("polya_content_units")
      .upsert(rows.map((row) => ({ ...row, source_id: oldId })), { onConflict: "id" });
    check("passage move", moveError);
  }
}

async function countStaged(sourceId: string): Promise<number> {
  const { count, error } = await service
    .from("polya_content_units")
    .select("id", { count: "exact", head: true })
    .eq("source_id", sourceId)
    .gte("ordinal", STAGED);
  check("passage count", error);
  return count ?? 0;
}

// Best-effort: the file is already gone from the course. An upload registered
// twice has two rows on one stored copy, which stays while either is left.
export async function removeUnusedUpload(userId: string, path: string): Promise<void> {
  const { data, error } = await service
    .from("polya_sources")
    .select("id")
    .eq("user_id", userId)
    .eq("storage_path", path)
    .limit(1);
  if (!error && data.length > 0) return;
  let failure = error;
  for (let i = 0; !error && i < 3; i++) {
    const removal = await service.storage.from(STORAGE_BUCKET).remove([path]);
    if (!removal.error) return;
    failure = removal.error as unknown as typeof error;
  }
  if (failure) console.error("[polya-import] stored upload left behind:", failure.message);
}
