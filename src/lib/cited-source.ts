import type { SupabaseClient } from "@supabase/supabase-js";

import { closedKeyLabel, isKey, keyIsClosed } from "../../supabase/functions/_shared/material-access.ts";

/**
 * The file and passage behind a citation. For an answer key the course's study mode keeps closed,
 * only what to call it: the passage isn't asked for, and no path or link comes back.
 */
export async function citedSource(
  db: SupabaseClient,
  { sourceId, unitId, signal }: { sourceId: string; unitId: string; signal: AbortSignal },
) {
  const signals = await db.from("polya_sources").select("course_id, title, module_name, folder_path, content_role")
    .eq("id", sourceId).abortSignal(signal).maybeSingle();
  if (signals.error) throw signals.error;
  if (!signals.data) return { state: "gone" as const };
  if (isKey(signals.data)) {
    const policy = await db.from("polya_course_policies").select("mode")
      .eq("course_id", signals.data.course_id).abortSignal(signal).maybeSingle();
    if (policy.error) throw policy.error;
    const mode: string = policy.data?.mode ?? "guided";
    if (keyIsClosed(signals.data, mode)) return { state: "closed" as const, label: closedKeyLabel(mode) };
  }
  // A whole file opened from a list (no cited passage) starts at its top.
  const units = db.from("polya_content_units").select("content").eq("source_id", sourceId);
  const [file, unit] = await Promise.all([
    db.from("polya_sources").select("origin, source_kind, storage_path, canvas_url, status, chunks_embedded")
      .eq("id", sourceId).abortSignal(signal).maybeSingle(),
    (unitId ? units.eq("id", unitId) : units.order("ordinal", { ascending: true }).limit(1)).abortSignal(signal).maybeSingle(),
  ]);
  if (file.error) throw file.error;
  if (!file.data) return { state: "gone" as const };
  return { state: "open" as const, row: file.data, unit: unit.data, unread: unit.error };
}
