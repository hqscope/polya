import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { canReadMaterial } from "./material-access.ts";
import { FOCUS_TYPES, focusedEvidence, materialRoles, materialTerms, type MaterialFocus } from "./material-focus.ts";
import { STAGED } from "./staged-passages.ts";
import type { RetrievedUnit } from "./retrieval-types.ts";

/** Read through the student's client, before the tutor meter or any model call.
 * Never broaden a missing or restricted selection to the entire course. */
export async function retrieveMaterial(
  db: SupabaseClient, userId: string, courseId: string, focus: MaterialFocus, message: string, mode: string,
): Promise<RetrievedUnit[]> {
  const { data: source, error } = await db.from("polya_sources")
    .select("title, status, content_role, module_name, folder_path")
    .eq("user_id", userId).eq("course_id", courseId).eq("id", focus.source_id).maybeSingle();
  if (error) throw new Error("source-unavailable");
  if (!source || !canReadMaterial(source, mode)) return [];

  const units = () => db.from("polya_content_units")
    .select("unit_id:id, source_id, unit_type, content_role, ordinal, heading_path, page_start, page_end, t_start_ms, t_end_ms, procedure_id, step_number, content")
    .eq("course_id", courseId).eq("user_id", userId).eq("source_id", focus.source_id)
    .lt("ordinal", STAGED).in("unit_type", FOCUS_TYPES).in("content_role", materialRoles(mode));

  let start = 0;
  if (focus.unit_id) {
    const { data: anchor, error: unitError } = await units().eq("id", focus.unit_id).maybeSingle();
    if (unitError) throw new Error("passage-unavailable");
    if (!anchor) return [];
    start = Math.max(0, anchor.ordinal - 3);
  }
  const terms = materialTerms(message);
  const [near, found] = await Promise.all([
    units().gte("ordinal", start).order("ordinal").limit(8),
    terms ? units().textSearch("search_vector", terms, { config: "english", type: "websearch" }).order("ordinal").limit(8)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (near.error || found.error) throw new Error("material-unavailable");
  return focusedEvidence(focus, source.title, mode, found.data as RetrievedUnit[], near.data as RetrievedUnit[]);
}
