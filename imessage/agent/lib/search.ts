// Course-material search for one linked student, run server-side with the service-role client.
// Mirrors Polya's own search; keep in step with:
//   - limits, budget, query cap:  polya/supabase/functions/polya-search/index.ts
//   - hybrid retrieval:           polya/supabase/functions/_shared/retrieval.ts (retrieve)
//   - query embedding request:    polya/supabase/functions/_shared/embeddings.ts (geminiBatch)
//   - course list:                polya/src/lib/mcp/data.ts (listCourses); mode via courses.ts
//
// Why not Polya's own path: polya-search needs the student's access token, and its two search
// functions (polya_match_units, polya_search_units_fts) select `where u.user_id = auth.uid()`.
// The service-role client has no auth.uid(), so they return nothing here. This file calls
// service-role-only twins that take the student id explicitly (polya_match_units_for_user,
// polya_search_units_fts_for_user; supabase/migrations/20261015195047_polya_imessage.sql).
//
// The service role bypasses RLS, so every read below filters by the student's user_id, and the
// course is resolved only from that student's own courses before any search runs.
import type { SupabaseClient } from "@supabase/supabase-js";

import { getCourseMode } from "./courses.ts";
import { appUrl as polyaUrl } from "./link.ts";
import { allowsKeys, keyIsClosed, keyIsWithheld } from "./material-access.ts";
import {
  courseChoices,
  matchCourse,
  PASSAGES_MAX,
  toSearchFound,
  type CourseChoice,
  type CourseRow,
  type SearchNotice,
  type SearchToolResult,
  type SourceMeta,
} from "./search-format.ts";
import {
  checkSearchQuery,
  EMBED_DIM,
  estimateEmbeddingUnits,
  FTS_CANDIDATES,
  fuseHits,
  isEmbedding,
  l2Normalize,
  parseUsageTotal,
  toVectorLiteral,
  VECTOR_CANDIDATES,
  withoutRoles,
  type RetrievedUnit,
} from "./search-rank.ts";
import { excludedRolesFor, type PolicyMode } from "./study-rules.ts";

// The same per-student windows as polya-search, so texting and the web app share one allowance.
const SEARCH_HOURLY_LIMIT = 120;
const SEARCH_HOURLY_BUCKET = "polya-search:hour";
const SEARCH_DAILY_LIMIT = 600; // polya-rate-limits.ts SEARCH_DAILY_LIMIT
const SEARCH_DAILY_BUCKET = "polya-search:day";

/** Each student's original files. Signed links last a week, long enough to come back to a chat. */
const DOCUMENTS_BUCKET = "polya_documents";
const DOC_LINK_SECONDS = 7 * 24 * 60 * 60;

const MATCH_RPC = "polya_match_units_for_user";
const FTS_RPC = "polya_search_units_fts_for_user";

/** A new version of a file waits at these passage numbers until it takes over (_shared/staged-passages.ts). */
const STAGED = 1_000_000;
/** The most the searches return, so leaving those out still leaves enough. */
const CANDIDATES_ASKED = 24;

const GEMINI_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents";
const GEMINI_TIMEOUT_MS = 8_000;

const SEARCH_FAILED = "Search failed. Try again in a moment.";

function rows<T>(data: unknown): T[] {
  return Array.isArray(data) ? (data as T[]) : [];
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : error instanceof Error ? error.name : "unknown";
}

// Logs only the error code: no query text, ids or keys.
function failure(message: string, step: string, error: unknown): Error {
  console.error(`[search] ${step} failed (${errorCode(error)})`);
  return new Error(message);
}

function notice(status: SearchNotice["status"], message: string, courses: CourseChoice[] = []): SearchNotice {
  return { status, message, courses };
}

export async function searchCourseMaterials(
  db: SupabaseClient,
  studentId: string,
  courseInput: string,
  query: string,
  signal?: AbortSignal,
): Promise<SearchToolResult> {
  const appUrl = polyaUrl().replace(/\/+$/, "");

  const queryCheck = checkSearchQuery(query);
  if (queryCheck === "too_long") {
    return notice("bad_query", "That search couldn't run. Keep the question under 2,000 characters.");
  }
  if (queryCheck === "missing") return notice("bad_query", "Say what to look for in the course.");

  const courses = await studentCourses(db, studentId);
  if (courses.length === 0) {
    return notice("no_courses", `The student hasn't added any courses to Polya yet. They can add one at ${appUrl}.`);
  }
  const pick = matchCourse(courses, courseInput);
  if (pick.kind === "ambiguous") {
    return notice(
      "pick_course",
      `More than one of the student's courses matches "${courseInput}". Ask which one they mean, then search again with that course.`,
      courseChoices(pick.candidates),
    );
  }
  if (pick.kind === "none") {
    return notice(
      "pick_course",
      `None of the student's courses matches "${courseInput}". Ask which one they mean, then search again with that course.`,
      courseChoices(courses),
    );
  }

  const course = pick.course;
  // Throws if the mode can't be read: never guess one that might allow answer keys.
  const mode = await getCourseMode(db, studentId, course.id);
  if (!(await withinSearchLimits(db, studentId))) {
    return notice("limited", "Polya's search limit for now has been reached. Try again later.");
  }

  const excludeRoles = excludedRolesFor(mode);
  const found = await retrieve(db, studentId, course.id, query.trim(), excludeRoles, signal);
  const units = withoutRoles(found, excludeRoles);
  const sources = await sourceMeta(db, studentId, course.id, units, mode);
  // Older imports can hold a key saved as ordinary material; its name still gives it away.
  const open = units.filter((unit) => {
    const source = sources.get(unit.source_id);
    return source ? !keyIsWithheld(source, mode) : allowsKeys(mode);
  });
  return toSearchFound(course, mode, open, sources, appUrl);
}

async function studentCourses(db: SupabaseClient, studentId: string): Promise<CourseRow[]> {
  const { data, error } = await db
    .from("polya_courses")
    .select("id, name, code, term_name, import_status")
    .eq("user_id", studentId)
    .order("created_at", { ascending: false });
  if (error) throw failure("Couldn't load the student's courses. Try again in a moment.", "courses", error);
  return rows<CourseRow>(data);
}

// polya-search's hourly window, then its daily cap. Both fail closed, as there.
async function withinSearchLimits(db: SupabaseClient, studentId: string): Promise<boolean> {
  try {
    const hourly = await db.rpc("claim_rate_limit", {
      p_subject: `user:${studentId}`,
      p_bucket: SEARCH_HOURLY_BUCKET,
      p_limit: SEARCH_HOURLY_LIMIT,
      p_window_seconds: 3_600,
    });
    if (hourly.error) console.error(`[search] hourly limit check failed (${errorCode(hourly.error)})`);
    if (hourly.error || hourly.data !== true) return false;

    const daily = await db.rpc("increment_usage_daily", {
      p_user_id: studentId,
      p_bucket: SEARCH_DAILY_BUCKET,
      p_units: 1,
    });
    if (daily.error) console.error(`[search] daily cap check failed (${errorCode(daily.error)})`);
    const total = daily.error ? null : parseUsageTotal(daily.data);
    return total !== null && total <= SEARCH_DAILY_LIMIT;
  } catch (error) {
    console.error(`[search] limit check failed (${errorCode(error)})`);
    return false;
  }
}

const current = (data: unknown) => rows<RetrievedUnit>(data).filter((unit) => unit.ordinal < STAGED);

async function retrieve(
  db: SupabaseClient,
  studentId: string,
  courseId: string,
  query: string,
  excludeRoles: string[],
  signal: AbortSignal | undefined,
): Promise<RetrievedUnit[]> {
  const fts = await db.rpc(FTS_RPC, {
    p_user_id: studentId,
    p_course_id: courseId,
    p_query: query,
    p_limit: CANDIDATES_ASKED,
    p_exclude_roles: excludeRoles,
  });
  if (fts.error) throw failure(SEARCH_FAILED, "full-text search", fts.error);

  // Semantic half. Any problem here (no key, budget spent, Gemini down) leaves the lexical half.
  let vectorHits: RetrievedUnit[] = [];
  const embedding = await queryEmbedding(db, studentId, query, signal);
  if (embedding) {
    const vector = await db.rpc(MATCH_RPC, {
      p_user_id: studentId,
      p_course_id: courseId,
      p_query_embedding: toVectorLiteral(embedding),
      p_limit: CANDIDATES_ASKED,
      p_exclude_roles: excludeRoles,
    });
    if (vector.error) console.error(`[search] semantic search failed (${errorCode(vector.error)})`);
    else vectorHits = current(vector.data).slice(0, VECTOR_CANDIDATES);
  }

  return fuseHits(vectorHits, current(fts.data).slice(0, FTS_CANDIDATES), PASSAGES_MAX);
}

/** The query's Gemini embedding, or null to search without it. Claims the shared Gemini budget first. */
async function queryEmbedding(
  db: SupabaseClient,
  studentId: string,
  query: string,
  signal: AbortSignal | undefined,
): Promise<number[] | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;

  const budget = await db.rpc("claim_ai_budget", {
    p_provider: "gemini",
    p_user_id: studentId,
    p_units: estimateEmbeddingUnits(query.length),
  });
  if (budget.error) console.error(`[search] Gemini budget check failed (${errorCode(budget.error)})`);
  if (budget.error || budget.data !== "allow") return null;

  const timeout = AbortSignal.timeout(GEMINI_TIMEOUT_MS);
  try {
    const response = await fetch(GEMINI_ENDPOINT, {
      method: "POST",
      // Key in a header, not the URL, so it never lands in a logged URL.
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        requests: [
          {
            model: "models/gemini-embedding-001",
            content: { parts: [{ text: query }] },
            taskType: "RETRIEVAL_QUERY",
            outputDimensionality: EMBED_DIM,
          },
        ],
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      console.error(`[search] query embedding failed (HTTP ${response.status})`);
      return null;
    }
    const body = (await response.json()) as { embeddings?: Array<{ values?: unknown }> };
    const values = body.embeddings?.[0]?.values;
    return isEmbedding(values) ? l2Normalize(values) : null;
  } catch (error) {
    if (signal?.aborted) throw error;
    console.error(`[search] query embedding failed (${errorCode(error)})`);
    return null;
  }
}

/** Titles and links for the passages' sources, read under the same student filter. PDFs get a signed
 * link to the student's own copy (opens right in iMessage); everything else keeps its Canvas link. */
async function sourceMeta(
  db: SupabaseClient,
  studentId: string,
  courseId: string,
  units: readonly RetrievedUnit[],
  mode: PolicyMode,
): Promise<Map<string, SourceMeta>> {
  const ids = Array.from(new Set(units.map((unit) => unit.source_id)));
  if (ids.length === 0) return new Map();
  const { data, error } = await db
    .from("polya_sources")
    .select("id, title, canvas_url, storage_path, source_kind, module_name, folder_path, content_role")
    .eq("user_id", studentId)
    .eq("course_id", courseId)
    .in("id", ids);
  if (error) {
    console.error(`[search] source details failed (${errorCode(error)})`);
    // With keys closed the search has to stop, because this is what tells a key apart. Otherwise
    // passages still carry titles from the search rows, and only links are lost.
    if (!allowsKeys(mode)) throw new Error(SEARCH_FAILED);
    return new Map();
  }
  const sources = rows<{
    id: string;
    title: string;
    canvas_url: string | null;
    storage_path: string | null;
    source_kind: string;
    module_name: string | null;
    folder_path: string | null;
    content_role: string | null;
  }>(data);
  // Only the student's own objects: these paths come from rows already filtered by user_id.
  const pdfPaths = sources.filter((r) => r.source_kind === "pdf" && r.storage_path && !keyIsClosed(r, mode)).map((r) => r.storage_path as string);
  const signed = new Map<string, string>();
  if (pdfPaths.length > 0) {
    const { data: urls, error: signError } = await db.storage
      .from(DOCUMENTS_BUCKET)
      .createSignedUrls(pdfPaths, DOC_LINK_SECONDS);
    if (signError) console.error(`[search] document links failed (${errorCode(signError)})`);
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  }
  return new Map(
    sources.map((row) => [
      row.id,
      {
        title: row.title,
        canvas_url: keyIsClosed(row, mode) ? null : row.canvas_url,
        module_name: row.module_name,
        folder_path: row.folder_path,
        content_role: row.content_role,
        doc_url: row.storage_path ? (signed.get(row.storage_path) ?? null) : null,
      },
    ]),
  );
}
