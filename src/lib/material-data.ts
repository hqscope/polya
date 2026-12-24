import type { SupabaseClient } from "@supabase/supabase-js";

import { FOCUS_TYPES, materialRoles } from "../../supabase/functions/_shared/material-focus.ts";
import {
  canReadMaterial,
  canTeachBack,
  materialLink,
  materialPassages,
  type Material,
  type MaterialUnit,
  type Passage,
} from "./materials.ts";

const FIELDS = "id, title, origin, source_kind, status, module_name, folder_path, content_role, created_at";
const PAGE_SIZE = 250;

// PostgREST installations can cap a page below the requested range. Advance
// by the actual rows received. Never silently present a partial document.
async function readPages<T>(
  page: (start: number, end: number) => PromiseLike<{ data: T[] | null; count: number | null; error: unknown }>,
  key: (row: T) => string | number,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string | number>();
  for (;;) {
    const { data, count, error } = await page(rows.length, rows.length + PAGE_SIZE - 1);
    if (error || !data) throw new Error("materials-unavailable");
    for (const row of data) {
      const id = key(row);
      if (seen.has(id)) throw new Error("materials-changed");
      seen.add(id);
      rows.push(row);
    }
    if (count !== null ? rows.length >= count : data.length < PAGE_SIZE) return rows;
    if (!data.length) throw new Error("materials-changed");
  }
}

export function courseMaterials(db: SupabaseClient, userId: string, courseId: string): Promise<Material[]> {
  return readPages<Material>(
    (start, end) => db.from("polya_sources")
      .select(FIELDS, { count: "exact" })
      .eq("user_id", userId).eq("course_id", courseId)
      .order("created_at", { ascending: false }).order("id")
      .range(start, end),
    (row) => row.id,
  );
}

export type Reading =
  | { state: "restricted" }
  | { state: "unavailable" }
  | {
      state: "ready";
      passages: Passage[];
      original: { href: string; label: string } | null;
    };

type OpenMaterial = {
  userId: string;
  courseId: string;
  sourceId: string;
  signal: AbortSignal;
} & ({ purpose: "teach-back" } | { purpose?: "reader"; canvasCourseId: string });

async function openOriginal(
  db: SupabaseClient,
  { userId, courseId, sourceId, canvasCourseId }: OpenMaterial & { canvasCourseId: string },
  source: Material & { storage_path: string | null; canvas_url: string | null },
) {
  const path = source.storage_path;
  if (
    path && (source.source_kind === "pdf" || source.source_kind === "image") &&
    (path.startsWith(`${userId}/${courseId}/${sourceId}/`) || path.startsWith(`${userId}/uploads/`)) &&
    path.split("/").every((part) => /^[a-z0-9_-][a-z0-9._-]*$/i.test(part))
  ) {
    // Short-lived, scoped to the signed-in student's copy. If storage is
    // unavailable the extracted text and a safe site link are still useful.
    const { data } = await db.storage.from("polya_documents").createSignedUrl(path, 300);
    if (data?.signedUrl) {
      return { href: data.signedUrl, label: source.source_kind === "pdf" ? "Open PDF" : "Open photo" };
    }
  }
  const link = materialLink(source.canvas_url, source.origin, canvasCourseId);
  return link ? { href: link.href, label: link.hostname } : null;
}

export async function openMaterial(db: SupabaseClient, params: OpenMaterial): Promise<Reading> {
  const { userId, courseId, sourceId, signal } = params;
  const teachBack = params.purpose === "teach-back";
  const sources = db.from("polya_sources");
  const details = teachBack ? sources.select(FIELDS) : sources.select(`${FIELDS}, storage_path, canvas_url`);
  // A student may have changed study mode on this very page since it loaded.
  const [metadata, policy] = await Promise.all([
    details.eq("id", sourceId).eq("course_id", courseId).eq("user_id", userId)
      .abortSignal(signal).maybeSingle(),
    db.from("polya_course_policies").select("mode")
      .eq("course_id", courseId).eq("user_id", userId).abortSignal(signal).maybeSingle(),
  ]);
  if (metadata.error || policy.error) throw new Error("materials-unavailable");
  const source = metadata.data;
  if (!source || source.id !== sourceId || source.status !== "ready") return { state: "unavailable" };
  const mode = policy.data?.mode ?? "guided";
  if (!canReadMaterial(source, mode) || (teachBack && !canTeachBack(source))) return { state: "restricted" };
  // Procedure rows repeat passages that already appear in the source.
  const units = await readPages<MaterialUnit>(
    (start, end) => db.from("polya_content_units")
      .select("id, ordinal, content, heading_path, page_start, page_end, t_start_ms, t_end_ms", { count: "exact" })
      .eq("source_id", sourceId).eq("course_id", courseId).eq("user_id", userId)
      .in("content_role", teachBack ? ["material"] : materialRoles(mode)).in("unit_type", FOCUS_TYPES)
      .order("ordinal").range(start, end).abortSignal(signal),
    (row) => row.ordinal,
  );
  signal.throwIfAborted();
  const original = teachBack ? null : await openOriginal(db, params, source).catch(() => null);
  return { state: "ready", passages: materialPassages(units, source.title), original };
}
