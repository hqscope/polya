// Replacing a source's saved passages without a moment where neither version is
// saved. There is no transaction across a re-read (a PDF takes many worker
// runs), so the new passages are written next to the old ones, numbered from
// STAGED, and moved down once every one is saved:
//
//   beginRebuild    old at 0…, nothing staged; chunks_embedded = STAGED
//   (write)         new at STAGED…, chunks_embedded = the next number
//   finishRebuild   status "embedding": the new version is whole
//     1. delete the old passages, then chunks_embedded = the new count
//     2. renumber the staged ones from 0, then "ready"
//
// Every step can be repeated, and polya_sources says which one a dead worker
// got to: chunks_embedded >= STAGED means nothing has been moved yet; below it,
// any staged passages belong to the saved version and only need renumbering. A
// source with nothing saved writes from 0 directly, as before.
import { replacedId } from "./file-replacement.ts";
import { service } from "./service.ts";
import type { SourceRow } from "./ingest.ts";
import { STAGED } from "./staged-passages.ts";
import { NO_TEXT_MESSAGE } from "./upload-checks.ts";

export { STAGED };
export const MOVE_BATCH = 200;
const READ_PAGE = 1000;

/** A read or write failed partway: the source is tried again from its saved state. */
export class PassageStoreError extends Error {
  readonly transient = true;
  constructor(what: string, detail: string) {
    super(`${what} failed: ${detail}`);
    this.name = "PassageStoreError";
  }
}

/** Another worker has this source now (or it was queued again): write nothing more. */
export class LeaseLostError extends Error {
  constructor(sourceId: string) {
    super(`lease on ${sourceId} was lost`);
    this.name = "LeaseLostError";
  }
}

export function check(what: string, error: { message: string } | null): void {
  if (error) throw new PassageStoreError(what, error.message);
}

/** Proves this worker still holds the source, and holds it for another full lease. */
export async function holdLease(source: SourceRow): Promise<void> {
  if (!source.claimed_at) return;
  const { data, error } = await service
    .from("polya_sources")
    .update({ claimed_at: new Date().toISOString() })
    .eq("id", source.id)
    .eq("claimed_at", source.claimed_at)
    .select("claimed_at");
  check("lease renewal", error);
  const held = (data as Array<{ claimed_at: string }> | null)?.[0];
  if (!held) throw new LeaseLostError(source.id);
  source.claimed_at = held.claimed_at;
}

/** Updates the source, keeping the in-memory row in step. */
export async function updateSource(source: SourceRow, patch: Partial<SourceRow>): Promise<void> {
  const { error } = await service.from("polya_sources").update(patch).eq("id", source.id);
  check("source update", error);
  Object.assign(source, patch);
}

/** Readies a source for new passages. Write them from source.chunks_embedded on. */
export async function beginRebuild(source: SourceRow): Promise<void> {
  await settle(source);
  // A new copy of a file (replace-file.ts) stays staged, so nothing finds it
  // beside the file it will replace.
  const start = replacedId(source) || (await countSaved(source.id)) > 0 ? STAGED : 0;
  await updateSource(source, { chunks_embedded: start });
}

/** Drops what a worker that died wrote past the saved cursor, so a step can be repeated. */
export async function clearPastCursor(source: SourceRow): Promise<void> {
  await holdLease(source);
  const { error } = await service
    .from("polya_content_units")
    .delete()
    .eq("source_id", source.id)
    .gte("ordinal", source.chunks_embedded);
  check("unsaved passage cleanup", error);
}

/**
 * The new version is written, up to `end`: make it the saved one. With nothing
 * new to show, the old passages stay and the status is `emptyStatus`.
 */
export async function finishRebuild(
  source: SourceRow,
  end: number,
  fields: Partial<SourceRow>,
  emptyStatus = "ready",
): Promise<string> {
  await holdLease(source);
  // A new copy of a file is not done until it has taken the file's place
  // (replace-file.ts), and one with nothing in it never does.
  const isCopy = replacedId(source) !== null;
  if (end % STAGED === 0) {
    if (isCopy && emptyStatus === "ready") {
      emptyStatus = "failed";
      fields = { ...fields, error: NO_TEXT_MESSAGE };
    }
    await settle(source);
    const kept = source.chunks_embedded > 0;
    // The saved passages aren't from these bytes, so never match them by hash.
    await updateSource(source, { ...fields, ...(kept ? { content_sha256: null } : {}), status: emptyStatus });
    return emptyStatus;
  }
  if (end < STAGED) {
    await updateSource(source, { ...fields, chunks_embedded: end, status: "ready" });
    return "ready";
  }
  await updateSource(source, { ...fields, chunks_embedded: end, status: "embedding" });
  return isCopy ? "embedding" : await swapIn(source);
}

/** Moves a whole staged version into place. Also what a claimed "embedding" source needs. */
export async function swapIn(source: SourceRow): Promise<string> {
  if (source.chunks_embedded >= STAGED) {
    await holdLease(source);
    const { error } = await service
      .from("polya_content_units")
      .delete()
      .eq("source_id", source.id)
      .lt("ordinal", STAGED);
    check("old passage removal", error);
    await pruneProcedures(source.id);
    await updateSource(source, { chunks_embedded: source.chunks_embedded - STAGED });
  }
  await moveStaged(source);
  await updateSource(source, { status: "ready" });
  return "ready";
}

/**
 * Leaves only the saved passages, whatever an earlier run left behind: drops a
 * half-written version, or finishes moving a whole one.
 */
export async function settle(source: SourceRow): Promise<void> {
  await holdLease(source);
  if (replacedId(source)) {
    await dropStaged(source.id);
    await updateSource(source, { chunks_embedded: 0, content_sha256: null });
    return;
  }
  if (source.chunks_embedded >= STAGED) {
    const saved = await countSaved(source.id);
    if (saved > 0) await dropStaged(source.id);
    // With no old passages left, the staged version was whole and is the saved one.
    await updateSource(source, {
      chunks_embedded: saved > 0 ? saved : source.chunks_embedded - STAGED,
      content_sha256: null,
    });
  }
  await moveStaged(source);
}

export async function dropStaged(sourceId: string): Promise<void> {
  const { error } = await service
    .from("polya_content_units")
    .delete()
    .eq("source_id", sourceId)
    .gte("ordinal", STAGED);
  check("staged passage removal", error);
  await pruneProcedures(sourceId);
}

async function countSaved(sourceId: string): Promise<number> {
  const { count, error } = await service
    .from("polya_content_units")
    .select("id", { count: "exact", head: true })
    .eq("source_id", sourceId)
    .lt("ordinal", STAGED);
  check("saved passage count", error);
  return count ?? 0;
}

// Renumbers staged passages from 0. Rows keep their ids; the other columns are
// sent only because an upsert must name every required one.
async function moveStaged(source: SourceRow): Promise<void> {
  while (true) {
    const { data, error } = await service
      .from("polya_content_units")
      .select("id, user_id, course_id, source_id, ordinal, content")
      .eq("source_id", source.id)
      .gte("ordinal", STAGED)
      .order("ordinal", { ascending: true })
      .limit(MOVE_BATCH);
    check("staged passage read", error);
    const rows = (data ?? []) as Array<{ ordinal: number }>;
    if (rows.length === 0) return;
    await holdLease(source);
    const { error: moveError } = await service
      .from("polya_content_units")
      .upsert(rows.map((row) => ({ ...row, ordinal: row.ordinal - STAGED })), { onConflict: "id" });
    check("passage renumbering", moveError);
  }
}

// Methods no passage points to any more (their steps go with them).
async function pruneProcedures(sourceId: string): Promise<void> {
  const all = await readAll("polya_procedures", "id", sourceId);
  if (all.length === 0) return;
  const used = new Set(await readAll("polya_content_units", "procedure_id", sourceId));
  const unused = all.filter((id) => !used.has(id));
  for (let i = 0; i < unused.length; i += 100) {
    const { error } = await service.from("polya_procedures").delete().in("id", unused.slice(i, i + 100));
    check("old method removal", error);
  }
}

async function readAll(table: string, column: string, sourceId: string): Promise<string[]> {
  const out: string[] = [];
  for (let from = 0; ; from += READ_PAGE) {
    const { data, error } = await service
      .from(table)
      .select(column === "id" ? "id" : `id, ${column}`)
      .eq("source_id", sourceId)
      .not(column, "is", null)
      .order("id", { ascending: true })
      .range(from, from + READ_PAGE - 1);
    check(`${table} read`, error);
    const rows = (data ?? []) as unknown as Array<Record<string, string>>;
    for (const row of rows) out.push(row[column]!);
    if (rows.length < READ_PAGE) return out;
  }
}
