// Course reads for the connector, always as the signed-in student: every
// query carries their access token, so row-level security limits it to their
// own courses exactly as in the web app. No service-role key is involved.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { TutorSource } from "../sse.ts";
import { getSupabaseConfig, getSupabaseFunctionsUrl } from "../supabase/config.ts";
import {
  excludedRolesFor,
  normalizeMode,
} from "../../../supabase/functions/_shared/study-rules.ts";
import { allowsKeys, assistantReadsKeys, canReadMaterial, keyIsClosed } from "../../../supabase/functions/_shared/material-access.ts";
import type { PolicyMode } from "../../../supabase/functions/_shared/prompts.ts";
import { searchFailureMessage } from "./format.ts";

export class ToolError extends Error {}

export interface CourseRow {
  id: string;
  name: string;
  code: string | null;
  term_name: string | null;
  import_status: string;
}

export type SearchHit = Omit<TutorSource, "source_id">;

const PASSAGE_MAX_CHARS = 1200;
const PASSAGES_MAX = 8;

export function userClient(accessToken: string): SupabaseClient {
  const { url, anonKey } = getSupabaseConfig();
  return createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function listCourses(db: SupabaseClient): Promise<CourseRow[]> {
  const { data, error } = await db
    .from("polya_courses")
    .select("id, name, code, term_name, import_status")
    .order("created_at", { ascending: false });
  if (error) throw new ToolError("Couldn't load your courses. Try again in a moment.");
  return (data ?? []) as CourseRow[];
}

export async function getCourse(db: SupabaseClient, courseId: string): Promise<CourseRow> {
  const { data, error } = await db
    .from("polya_courses")
    .select("id, name, code, term_name, import_status")
    .eq("id", courseId)
    .maybeSingle();
  // 22P02: the handle isn't a uuid, so it can't be one of the student's courses.
  if (error && error.code !== "22P02") {
    console.error("[polya-mcp] course read failed:", error);
    throw new ToolError("Couldn't load that course. Try again in a moment.");
  }
  if (error || !data) {
    throw new ToolError("That course isn't in your Polya account. Call list_my_courses for the right one.");
  }
  return data as CourseRow;
}

// A mode that can't be read must stop the tool: falling back to Guided would
// loosen a course the student set to Practice.
export async function getMode(db: SupabaseClient, courseId: string): Promise<PolicyMode> {
  const { data, error } = await db
    .from("polya_course_policies")
    .select("mode")
    .eq("course_id", courseId)
    .maybeSingle();
  if (error) {
    console.error("[polya-mcp] study mode read failed:", error);
    throw new ToolError("Couldn't check this course's study mode. Try again in a moment.");
  }
  return normalizeMode((data as { mode?: string } | null)?.mode);
}

// Retrieval stays in the polya-search function (it owns the embedding key,
// rate limits and budget). Roles to withhold are decided here from the course
// mode, never taken from the model.
export async function searchCourse(
  accessToken: string,
  courseId: string,
  query: string,
  mode: PolicyMode,
): Promise<SearchHit[]> {
  const response = await fetch(`${getSupabaseFunctionsUrl()}/polya-search`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ course_id: courseId, query, exclude_roles: excludedRolesFor(mode) }),
  });
  if (!response.ok) {
    const errorBody: unknown = await response.json().catch(() => null);
    throw new ToolError(searchFailureMessage(response.status, errorBody));
  }
  const body = (await response.json()) as { results?: SearchHit[] };
  return body.results ?? [];
}

interface UnitRow {
  id: string;
  content: string;
  source: { status: string; title: string; module_name: string | null; folder_path: string | null; content_role: string } | null;
}

/**
 * The hits this mode lets an assistant read, with longer passages than the search snippet for the
 * first few, and which of them come from answer keys the student can't open. Read under the
 * student's RLS. A read that fails stops the tool: an answer key can't be told apart without it.
 */
export async function passagesFor(
  db: SupabaseClient,
  hits: SearchHit[],
  mode: PolicyMode,
): Promise<{ open: SearchHit[]; passages: Map<string, string>; closedKeys: Set<string> }> {
  if (hits.length === 0) return { open: [], passages: new Map(), closedKeys: new Set() };
  const { data, error } = await db
    .from("polya_content_units")
    .select("id, content, source:polya_sources(status, title, module_name, folder_path, content_role)")
    .in("id", hits.map((hit) => hit.unit_id));
  if (error) {
    console.error("[polya-mcp] passage read failed:", error);
    throw new ToolError("Couldn't read those passages. Try again in a moment.");
  }
  const units = new Map((data as unknown as UnitRow[]).map((row) => [row.id, row]));
  const open = hits.filter((hit) => {
    if (allowsKeys(mode)) return true;
    const source = units.get(hit.unit_id)?.source;
    return source != null && (assistantReadsKeys(mode) || canReadMaterial(source, mode));
  });
  return {
    open,
    closedKeys: new Set(open.filter((hit) => keyIsClosed(units.get(hit.unit_id)?.source ?? {}, mode)).map((hit) => hit.unit_id)),
    passages: new Map(
      open.slice(0, PASSAGES_MAX).flatMap((hit) => {
        const unit = units.get(hit.unit_id);
        return unit ? [[hit.unit_id, unit.content.slice(0, PASSAGE_MAX_CHARS)] as const] : [];
      }),
    ),
  };
}
