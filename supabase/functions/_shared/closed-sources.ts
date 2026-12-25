import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { allowsKeys, closedKeyLabel, keyIsClosed, type KeySignals } from "./material-access.ts";
import type { EvidenceSource } from "./prompts.ts";

/** A key's place in the numbered list: no name, passage, page or ids. */
export function closedSource(n: number, mode: string | null | undefined): EvidenceSource {
  return {
    n,
    unit_id: "",
    source_id: "",
    title: closedKeyLabel(mode),
    unit_type: "chunk",
    page_start: null,
    page_end: null,
    t_start_ms: null,
    t_end_ms: null,
    snippet: "",
    closed: true,
  };
}

const IDS_PER_READ = 100;

/**
 * Saved source lists as the student may see them now. Older rows hold passages from keys, and a
 * course's mode can change after an answer. If the files can't be read, the lists come back empty.
 */
export async function closeKeySources(
  db: SupabaseClient,
  mode: string | null | undefined,
  saved: readonly unknown[],
  forUserId?: string,
): Promise<EvidenceSource[][]> {
  const lists = saved.map((list) => (Array.isArray(list) ? (list as EvidenceSource[]) : []));
  if (allowsKeys(mode)) return lists;
  const ids = [...new Set(lists.flat().map((source) => source.source_id).filter(Boolean))];
  const reads = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / IDS_PER_READ) }, (_, i) => {
      const query = db.from("polya_sources").select("id, title, module_name, folder_path, content_role")
        .in("id", ids.slice(i * IDS_PER_READ, (i + 1) * IDS_PER_READ));
      return forUserId ? query.eq("user_id", forUserId) : query;
    }),
  );
  if (reads.some((read) => read.error)) {
    console.error("[polya] cited files didn't load");
    return lists.map(() => []);
  }
  const files = new Map(reads.flatMap((read) => (read.data ?? []) as (KeySignals & { id: string })[]).map((file) => [file.id, file]));
  return lists.map((list) =>
    list.map((source) =>
      // A removed file still has the name it was cited by.
      source.closed || keyIsClosed(files.get(source.source_id) ?? { title: source.title }, mode)
        ? closedSource(source.n, mode)
        : source
    )
  );
}
