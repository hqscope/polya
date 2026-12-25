import type { SupabaseClient } from "@supabase/supabase-js";

import { FOCUS_TYPES, isRecordId, materialRoles } from "../../supabase/functions/_shared/material-focus.ts";
import { STAGED as REPLACING_FROM } from "../../supabase/functions/_shared/staged-passages.ts";
import { courseShortName, namePatterns } from "./message-search.ts";
import { BOOKMARK_LIMIT, type ReadingMark } from "./reading-history.ts";
import {
  canReadMaterial,
  canTeachBack,
  materialGroup,
  materialLink,
  materialPassages,
  passageExcerpt,
  passageHeading,
  passageLocation,
  type Material,
  type MaterialUnit,
  type Passage,
} from "./materials.ts";

const FIELDS = "id, title, origin, source_kind, status, module_name, folder_path, content_role, created_at, error, canvas_id, next_attempt_at";
const PAGE_SIZE = 1000;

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

export function courseMaterials(db: SupabaseClient, userId: string, courseId: string) {
  return readPages<Material & { error: string | null; canvas_id: string | null; next_attempt_at: string | null }>(
    (start, end) => db.from("polya_sources")
      .select(FIELDS, { count: "exact" })
      .eq("user_id", userId).eq("course_id", courseId)
      .order("created_at", { ascending: false }).order("id")
      .range(start, end),
    (row) => row.id,
  );
}

export type SavedPassage = {
  sourceId: string;
  unitId: string;
  title: string;
  group: string;
  number: number;
  heading: string;
  location: string;
};

type PassageLabel = Omit<MaterialUnit, "content"> & {
  source_id: string; content_role: string; unit_type: string;
};

// A full list of 200 bookmarks can exceed the URL limit on a single read.
function batches<T>(items: T[]) {
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += 40) groups.push(items.slice(i, i + 40));
  return groups;
}

// Only fetch the labels for saved passages. The reader checks permission
// again, including the current course policy, when opening a particular file.
export async function savedPassages(db: SupabaseClient, { userId, courseId, bookmarks, signal }: {
  userId: string; courseId: string; bookmarks: readonly ReadingMark[]; signal: AbortSignal;
}): Promise<SavedPassage[]> {
  const marks = bookmarks.slice(0, BOOKMARK_LIMIT).filter((m) => isRecordId(m.sourceId) && isRecordId(m.unitId));
  if (!marks.length) return [];
  signal.throwIfAborted();
  const ids = [...new Set(marks.map((m) => m.sourceId))];
  const [policy, sources] = await Promise.all([
    db.from("polya_course_policies").select("mode")
      .eq("course_id", courseId).eq("user_id", userId).abortSignal(signal).maybeSingle(),
    Promise.all(batches(ids).map((batch) => readPages<Material>(
      (start, end) => db.from("polya_sources").select(FIELDS, { count: "exact" })
        .eq("course_id", courseId).eq("user_id", userId).in("id", batch)
        .order("id").range(start, end).abortSignal(signal),
      (row) => row.id,
    ))),
  ]);
  signal.throwIfAborted();
  if (policy.error) throw new Error("materials-unavailable");
  const mode = policy.data?.mode ?? "guided";
  const allowed = new Map(sources.flat().filter((s) => canReadMaterial(s, mode)).map((s) => [s.id, s]));
  const valid = marks.filter((m) => allowed.has(m.sourceId));
  const roles = materialRoles(mode);
  const units = await Promise.all(batches(valid).map((batch) => readPages<PassageLabel>(
    (start, end) => db.from("polya_content_units")
      .select("id, source_id, content_role, unit_type, ordinal, heading_path, page_start, page_end, t_start_ms, t_end_ms", { count: "exact" })
      .eq("course_id", courseId).eq("user_id", userId)
      .in("source_id", [...new Set(batch.map((m) => m.sourceId))]).in("id", batch.map((m) => m.unitId))
      .in("content_role", roles).in("unit_type", FOCUS_TYPES).lt("ordinal", REPLACING_FROM)
      .order("id").range(start, end).abortSignal(signal),
    (row) => row.id,
  )));
  signal.throwIfAborted();
  const labels = new Map(units.flat().map((u) => [u.id, u]));
  return valid.flatMap(({ sourceId, unitId }) => {
    const source = allowed.get(sourceId);
    const unit = labels.get(unitId);
    if (!source || unit?.source_id !== sourceId || !roles.includes(unit.content_role) ||
        !FOCUS_TYPES.includes(unit.unit_type)) return [];
    return [{
      sourceId, unitId, title: source.title, group: materialGroup(source), number: unit.ordinal + 1,
      heading: passageHeading(source.title, unit.heading_path),
      location: passageLocation(unit),
    }];
  });
}

export type PassageHit = { sourceId: string; unitId: string; title: string; location: string; excerpt: string };

/** A file in another course; `unitId` is set when a passage in it matched rather than its name. */
export type CourseFileHit = Omit<PassageHit, "unitId"> & { unitId?: string; course: string; courseName: string };

const OTHER_COURSES = 40;
const NAMED_FILES = 200;
const PER_COURSE = 3;

type FoundUnit = Omit<MaterialUnit, "id"> & {
  unit_id: string; source_id: string; unit_type: string; content_role: string; title: string;
};

/**
 * Best matches first, under the study mode set now: it can have changed on this
 * page or in another tab. Files that mode closes are left out here, by name as well as by tag.
 */
export async function searchPassages(db: SupabaseClient, { userId, courseId, query, signal }: {
  userId: string; courseId: string; query: string; signal: AbortSignal;
}): Promise<{ mode: string; hits: PassageHit[] }> {
  const policy = await db.from("polya_course_policies").select("mode")
    .eq("course_id", courseId).eq("user_id", userId).abortSignal(signal).maybeSingle();
  if (policy.error) throw new Error("search-unavailable");
  const mode: string = policy.data?.mode ?? "guided";
  const hits = await passagesUnder(db, mode, { courseId, query, signal });
  const files = await Promise.all(batches([...new Set(hits.map((hit) => hit.sourceId))]).map((ids) =>
    db.from("polya_sources").select(FIELDS).eq("course_id", courseId).eq("user_id", userId).in("id", ids).abortSignal(signal)));
  if (files.some((read) => read.error)) throw new Error("search-unavailable");
  const open = new Set(files.flatMap((read) => (read.data ?? []) as unknown as Material[])
    .filter((file) => canReadMaterial(file, mode)).map((file) => file.id));
  return { mode, hits: hits.filter((hit) => open.has(hit.sourceId)) };
}

async function passagesUnder(db: SupabaseClient, mode: string, { courseId, query, signal }: {
  courseId: string; query: string; signal: AbortSignal;
}): Promise<PassageHit[]> {
  const roles = materialRoles(mode);
  const { data, error } = await db.rpc("polya_search_units_fts", {
    p_course_id: courseId, p_query: query, p_limit: 24, p_exclude_roles: roles.includes("solution_key") ? [] : ["solution_key"],
  }).abortSignal(signal);
  if (error || !data) throw new Error("search-unavailable");
  return (data as FoundUnit[])
    .filter((unit) => roles.includes(unit.content_role) && FOCUS_TYPES.includes(unit.unit_type) && unit.ordinal < REPLACING_FROM)
    .map((unit) => ({
      sourceId: unit.source_id, unitId: unit.unit_id, title: unit.title,
      location: passageLocation(unit), excerpt: passageExcerpt(unit.content, query),
    }));
}

/** Files and passages in the student's other courses, each under that course's own study mode. */
export async function searchOtherCourses(db: SupabaseClient, { userId, courseId, query, signal }: {
  userId: string; courseId: string; query: string; signal: AbortSignal;
}): Promise<CourseFileHit[]> {
  const [courses, policies] = await Promise.all([
    db.from("polya_courses").select("id, name, code").eq("user_id", userId).neq("id", courseId)
      .order("created_at", { ascending: false }).limit(OTHER_COURSES).abortSignal(signal),
    db.from("polya_course_policies").select("course_id, mode").eq("user_id", userId).abortSignal(signal),
  ]);
  if (courses.error || policies.error) throw new Error("search-unavailable");
  if (!courses.data.length) return [];
  const modes = new Map(policies.data.map((policy) => [policy.course_id, policy.mode as string]));
  const modeOf = (id: string) => modes.get(id) ?? "guided";
  const files = () => db.from("polya_sources").select(`course_id, ${FIELDS}`).eq("user_id", userId);

  let named = files().in("course_id", courses.data.map((course) => course.id)).eq("status", "ready");
  for (const pattern of namePatterns(query)) named = named.ilike("title", pattern);
  const [titles, passages] = await Promise.all([
    named.order("created_at", { ascending: false }).limit(NAMED_FILES).abortSignal(signal),
    Promise.all(courses.data.map((course) => passagesUnder(db, modeOf(course.id), { courseId: course.id, query, signal }))),
  ]);
  const inside = await Promise.all(batches([...new Set(passages.flat().map((hit) => hit.sourceId))])
    .map((ids) => files().in("id", ids).abortSignal(signal)));
  if (titles.error || inside.some((read) => read.error)) throw new Error("search-unavailable");

  type CourseFile = Material & { course_id: string };
  const readable = (rows: unknown) => ((rows ?? []) as CourseFile[]).filter((file) => canReadMaterial(file, modeOf(file.course_id)));
  const byName = readable(titles.data);
  const open = new Set(readable(inside.flatMap((read) => read.data ?? [])).map((file) => file.id));
  for (const file of byName) open.delete(file.id);
  return courses.data.flatMap((course, index) => {
    const place = { course: course.id as string, courseName: courseShortName(course) };
    return [
      ...byName.filter((file) => file.course_id === course.id).map((file) => ({ ...place, sourceId: file.id, title: file.title, location: "", excerpt: "" })),
      ...passages[index]!.filter((hit) => open.has(hit.sourceId)).map((hit) => ({ ...place, ...hit })),
    ].slice(0, PER_COURSE);
  });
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
      .lt("ordinal", REPLACING_FROM).order("ordinal").range(start, end).abortSignal(signal),
    (row) => row.ordinal,
  );
  signal.throwIfAborted();
  const original = teachBack ? null : await openOriginal(db, params, source).catch(() => null);
  return { state: "ready", passages: materialPassages(units, source.title), original };
}
