// Hybrid retrieval: vector (pgvector) + full-text, fused with RRF, then
// expanded (neighbor ordinals + procedure parent/siblings) into evidence.
import { rrfMerge, RRF_K } from "./rrf.ts";
import { dedupeBySignature, roleWeight } from "./rank.ts";
import { embedQuery, toVectorLiteral } from "./embeddings.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import type { RetrievedUnit } from "./retrieval-types.ts";
import { hideStaged } from "./staged-passages.ts";
import { isKey } from "./material-access.ts";

export type { RetrievedUnit } from "./retrieval-types.ts";

const VECTOR_CANDIDATES = 12;
const FTS_CANDIDATES = 12;
// Asked for (the most the searches return), so hiding some still leaves enough.
const CANDIDATES_ASKED = 24;
const EVIDENCE_MAX = 8;
const MIN_VECTOR_SIMILARITY = 0.25; // vector-only hits below this are dropped

/** A course search with the passages around each hit. */
export async function retrieve(...args: Parameters<typeof searchCourse>): Promise<RetrievedUnit[]> {
  const [userClient, courseId, , excludeRoles = [], forUserId] = args;
  return await expand(userClient, courseId, await searchCourse(...args), excludeRoles, forUserId);
}

// Runs the two RPCs (as the user, via their JWT client), fuses and filters.
// `excludeRoles` drops solution keys in Practice mode.
//
// `forUserId` is for a caller with no student session (polya-study's iMessage
// path passes the service-role client, where auth.uid() is null): it switches
// to the user-scoped twins of the two RPCs
// (20261015195047_polya_imessage.sql) and filters expansions by that user.
export async function searchCourse(
  userClient: SupabaseClient,
  courseId: string,
  query: string,
  excludeRoles: string[] = [],
  forUserId?: string,
): Promise<RetrievedUnit[]> {
  const queryEmbedding = await embedQuery(query);
  const scope = forUserId ? { p_user_id: forUserId } : {};

  const [vectorRes, ftsRes] = await Promise.all([
    userClient.rpc(forUserId ? "polya_match_units_for_user" : "polya_match_units", {
      ...scope,
      p_course_id: courseId,
      p_query_embedding: toVectorLiteral(queryEmbedding),
      p_limit: CANDIDATES_ASKED,
      p_exclude_roles: excludeRoles,
    }),
    userClient.rpc(forUserId ? "polya_search_units_fts_for_user" : "polya_search_units_fts", {
      ...scope,
      p_course_id: courseId,
      p_query: query,
      p_limit: CANDIDATES_ASKED,
      p_exclude_roles: excludeRoles,
    }),
  ]);

  const [vectorShown, ftsShown] = await Promise.all(
    [vectorRes, ftsRes].map((res) => hideStaged(userClient, (res.data ?? []) as RetrievedUnit[])),
  );
  const vectorHits = vectorShown!.slice(0, VECTOR_CANDIDATES);
  const ftsHits = ftsShown!.slice(0, FTS_CANDIDATES);
  // One search failing leaves the other's results. With nothing to show for it,
  // a failure mustn't pass for "the course has nothing on this".
  for (const [name, res] of [["vector", vectorRes], ["text", ftsRes]] as const) {
    if (res.error) console.error(`[polya] ${name} search failed:`, res.error.message);
  }
  if ((vectorRes.error || ftsRes.error) && vectorHits.length + ftsHits.length === 0) {
    throw new Error("course search failed");
  }
  const ftsIds = new Set(ftsHits.map((hit) => hit.unit_id));

  // Adapted lexical floor: drop weak vector-only hits unless they also matched
  // lexically (guards against a purely-semantic near-miss dominating).
  const vectorFiltered = vectorHits.filter(
    (hit) => hit.score >= MIN_VECTOR_SIMILARITY || ftsIds.has(hit.unit_id),
  );

  // Fuse with a mild role weight so lecture/reading material outranks repetitive
  // assignment/quiz logistics, then drop near-duplicate chunks (e.g. the many
  // identical "submit this quiz…" blurbs) before taking the top evidence.
  const fused = rrfMerge(
    vectorFiltered,
    ftsHits,
    (hit) => hit.unit_id,
    RRF_K,
    (hit) => roleWeight(hit.content_role),
  );
  return dedupeBySignature(fused).slice(0, EVIDENCE_MAX);
}

// Expand the fused hits: pull ±1 ordinal neighbors (same source) and, for a
// procedure_step hit, its parent procedure + all sibling steps. Expansions
// honor `excludeRoles` too: a solution key sitting next to a material hit must
// not ride in as a neighbor. Files named as a key go too, however they're tagged; where
// keys are allowed as evidence, their passages are marked so the student is never shown them closed.
export async function expand(
  userClient: SupabaseClient,
  courseId: string,
  hits: RetrievedUnit[],
  excludeRoles: string[],
  forUserId?: string,
): Promise<RetrievedUnit[]> {
  const byId = new Map<string, RetrievedUnit>();
  // RLS scopes a student's client; a service-role client needs the user filter.
  const units = () => {
    const query = userClient.from("polya_content_units").select(unitSelect()).eq("course_id", courseId);
    return forUserId ? query.eq("user_id", forUserId) : query;
  };
  for (const hit of hits) byId.set(hit.unit_id, hit);
  const excluded = new Set(excludeRoles);
  const keep = (row: RetrievedUnit) => !byId.has(row.unit_id) && !excluded.has(row.content_role);

  const neighborKeys: Array<{ source_id: string; ordinal: number }> = [];
  const procedureIds = new Set<string>();

  for (const hit of hits) {
    neighborKeys.push({ source_id: hit.source_id, ordinal: hit.ordinal - 1 });
    neighborKeys.push({ source_id: hit.source_id, ordinal: hit.ordinal + 1 });
    if (hit.procedure_id) procedureIds.add(hit.procedure_id);
  }

  const orFilter = neighborKeys
    .map((key) => `and(source_id.eq.${key.source_id},ordinal.eq.${key.ordinal})`)
    .join(",");
  const [keyFiles, neighbors, steps] = await Promise.all([
    readKeyFiles(userClient, hits, forUserId),
    neighborKeys.length > 0 ? units().or(orFilter) : null,
    procedureIds.size > 0 ? units().in("procedure_id", Array.from(procedureIds)) : null,
  ]);
  if (neighbors?.error) console.error("[polya] neighbor passages failed:", neighbors.error.message);
  if (steps?.error) console.error("[polya] method steps failed:", steps.error.message);
  for (const row of [...(neighbors?.data ?? []), ...(steps?.data ?? [])] as unknown as RetrievedUnit[]) {
    if (keep(row)) byId.set(row.unit_id, { ...row, score: 0 });
  }

  // Order: original fused hits first (by their fused rank), then expansions,
  // grouped by source and ordinal so evidence reads coherently.
  const originalOrder = new Map(hits.map((hit, i) => [hit.unit_id, i]));
  const marked = Array.from(byId.values(), (unit) => ({
    ...unit,
    // A file that wasn't read back (it was just removed) counts as a key.
    is_key: unit.content_role === "solution_key" || (keyFiles.get(unit.source_id) ?? true),
  }));
  return marked.filter((unit) => !(unit.is_key && excluded.has("solution_key"))).sort((a, b) => {
    const ra = originalOrder.get(a.unit_id) ?? 1000;
    const rb = originalOrder.get(b.unit_id) ?? 1000;
    if (ra !== rb) return ra - rb;
    if (a.source_id !== b.source_id) return a.source_id.localeCompare(b.source_id);
    return a.ordinal - b.ordinal;
  });
}

/**
 * Whether each hit's file is an answer key. Neighbors and sibling steps come from the same files.
 * A read that fails stops the turn: a key can't be told apart without it.
 */
async function readKeyFiles(userClient: SupabaseClient, hits: RetrievedUnit[], forUserId?: string): Promise<Map<string, boolean>> {
  if (hits.length === 0) return new Map();
  const query = userClient.from("polya_sources").select("id, title, module_name, folder_path, content_role")
    .in("id", [...new Set(hits.map((hit) => hit.source_id))]);
  const { data, error } = await (forUserId ? query.eq("user_id", forUserId) : query);
  if (error) throw new Error("course search failed");
  return new Map((data ?? []).map((source) => [source.id as string, isKey(source)]));
}

// The unit column projection matching RetrievedUnit (title comes via a join in
// the RPCs; for direct table reads we fill it from the sources table separately
// if needed — here heading_path already carries the source title).
function unitSelect(): string {
  return "unit_id:id, source_id, unit_type, content_role, ordinal, heading_path, page_start, page_end, t_start_ms, t_end_ms, procedure_id, step_number, content";
}
