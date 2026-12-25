// While a source is read again, its new passages sit next to the old ones,
// numbered from STAGED (replace-passages.ts). Search looks at every saved
// passage, so it has to leave those out until they take over.
import { replacedId } from "./file-replacement.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";

/** Above any real passage number, well inside a Postgres integer. */
export const STAGED = 1_000_000;

/**
 * Drops hits from a version that hasn't replaced the old one yet, and from a new
 * copy of a file that hasn't taken the file's place. Once a source's own old
 * passages are gone the staged ones are the only copy, so they stay; so does
 * everything when a check fails.
 */
export async function hideStaged<T extends { source_id: string; ordinal: number }>(
  db: SupabaseClient,
  hits: T[],
): Promise<T[]> {
  const ids = [...new Set(hits.filter((hit) => hit.ordinal >= STAGED).map((hit) => hit.source_id))];
  if (ids.length === 0) return hits;
  const { data } = await db.from("polya_sources").select("id, origin, canvas_id").in("id", ids).gte("chunks_embedded", STAGED);
  const hidden = new Set<string>();
  await Promise.all(((data ?? []) as Array<{ id: string; origin: string; canvas_id: string | null }>).map(async (source) => {
    const { id } = source;
    if (replacedId(source)) return void hidden.add(id);
    const { data: old } = await db.from("polya_content_units")
      .select("id").eq("source_id", id).lt("ordinal", STAGED).limit(1);
    if (old?.length) hidden.add(id);
  }));
  return hits.filter((hit) => hit.ordinal < STAGED || !hidden.has(hit.source_id));
}
