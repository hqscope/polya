// polya-import — enumerate a Canvas course (or a course website) into queued
// sources, report import progress, and register manually-uploaded transcripts.
// Actions: start | status | add_upload. (The `process` state machine that
// fetches/parses/chunks/embeds is added in M3.)
import { corsHeaders, json } from "../_shared/cors.ts";
import { HttpError, requireAuthUser } from "../_shared/auth-user.ts";
import { assertCourseOwned, assertUserStoragePath } from "../_shared/authz.ts";
import { loadConnectionWithToken } from "../_shared/connections.ts";
import { service, STORAGE_BUCKET } from "../_shared/service.ts";
import {
  CanvasAuthError,
  CanvasClient,
  extractKalturaEntryIds,
  type CanvasFileMeta,
} from "../_shared/canvas.ts";
import {
  listCourseMediaEntries,
  openCourseMediaSession,
  type KalturaMediaEntry,
} from "../_shared/kaltura.ts";
import { classifyContentRole } from "../_shared/content-roles.ts";
import { imagesFromMeta, isChatImagePath, PHOTOS_NEED_ACCOUNT_MESSAGE } from "../_shared/chat-images.ts";
import {
  cleanCourseName,
  cleanUploadTitle,
  IMAGE_TOO_LARGE_MESSAGE,
  isDocumentText,
  isValidUploadPath,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  UPLOAD_TOO_LARGE_MESSAGE,
  uploadSpecFor,
} from "../_shared/upload-checks.ts";
import { DOCUMENT_TOO_LONG_MESSAGE, MAX_DOCUMENT_BYTES } from "../_shared/document-text.ts";
import { LARGE_PDF_BYTES } from "../_shared/ocr-pages.ts";
import { replacementKey, SETTLED_STATUSES, UNREAD_STATUSES, UPLOAD_ORIGINS } from "../_shared/file-replacement.ts";
import { isKey } from "../_shared/material-access.ts";
import { removeUnusedUpload } from "../_shared/replace-file.ts";
import { diffSources, type EnumeratedSource, type ExistingSourceRow } from "../_shared/enumerate.ts";
import {
  advanceClaimedSource,
  finishOrWait,
  newAdvanceContext,
  processOneStep,
  SOURCE_COLUMNS,
  uploadProblem,
  type Connection,
} from "../_shared/process.ts";
import { downloadFromStorage, type SourceRow } from "../_shared/ingest.ts";
import {
  assertStorageRoom,
  STORAGE_FULL_STATUS,
  StorageFullError,
  storageFullBody,
} from "../_shared/storage-quota.ts";
import { claimRateLimit, rateLimitedResponse } from "../_shared/rate-limit.ts";
import {
  HOUR_SECONDS,
  IMPORT_MAX_BODY_BYTES,
  IMPORT_MAX_BODY_BYTES_WITH_SEED_FIXTURE,
  importRateWindow,
} from "../_shared/polya-rate-limits.ts";
import { isWaiting, LONG_WAIT_MS } from "../_shared/backoff.ts";
import { readJsonCapped } from "../_shared/read-json-capped.ts";
import {
  crawlCourseSite,
  MAX_HTML_BYTES,
  normalizeSiteUrl,
  planSiteSources,
  diffSiteSources,
  type SiteCrawl,
  type SiteImportMode,
  SiteUnreachableError,
  SiteUrlError,
} from "../_shared/course-site.ts";
import { fetchPublic } from "../_shared/safe-fetch.ts";
import {
  ALLOW_ALL_ROBOTS,
  assertPublicHost,
  parseRobotsTxt,
  robotsAllows,
  type RobotsRules,
} from "../_shared/site-policy.ts";
import { WEB_ORIGINS } from "../_shared/web-sources.ts";
import { bearerToken, secretMatches } from "../_shared/service-role.ts";
import { idleMove, nextPumpMove } from "../_shared/pump-plan.ts";
import { isRecordId } from "../_shared/material-focus.ts";
import { releaseCourseOcrFiles } from "../_shared/ocr-uploads.ts";

// Local-only escape hatch so the mock-Canvas integration test can point a
// connection at 127.0.0.1. Never set in the deployed project.
const ALLOW_INSECURE_CANVAS = Deno.env.get("POLYA_ALLOW_INSECURE_CANVAS") === "1";
// Labels this function's Canvas token uses in the audit log.
const SOURCE = "polya-import";

// `seed_fixture` writes arbitrary uploaded bytes through the service role and
// queues them for OCR/embedding, so it only exists where this flag is set
// (local dev, QA). Unset in production: the action is refused like an unknown one.
const SEED_FIXTURE_ENABLED = Deno.env.get("POLYA_ENABLE_SEED_FIXTURE") === "1";
const MAX_BODY_BYTES = SEED_FIXTURE_ENABLED
  ? IMPORT_MAX_BODY_BYTES_WITH_SEED_FIXTURE
  : IMPORT_MAX_BODY_BYTES;

// Background worker (pump) config. The import runs server-side: `start` queues
// sources and kicks a self-chaining worker that claims a batch, processes it
// concurrently, and re-invokes itself until the queue drains — so imports keep
// going after the user navigates away or closes the tab.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
// Low-privilege shared secret so the pg_cron sweeper (which can't hold the
// service-role key) can trigger the worker. Sent in the x-polya-pump-secret
// header alongside the public anon key (to pass the JWT gateway).
const PUMP_SECRET = Deno.env.get("POLYA_PUMP_SECRET") ?? "";
const PUMP_BATCH = 3; // sources advanced concurrently per cycle (bounds Gemini load)
const PUMP_BUDGET_MS = 60_000; // per-invocation wall budget, then hand off to a fresh one
// When every pending source is waiting out a retry backoff longer than this,
// the worker parks (drops its lease and exits) instead of chaining idle
// self-invocations; the pg_cron sweeper re-kicks once work comes due.
const PARK_MS = LONG_WAIT_MS;
const LEASE_TTL_SECONDS = 150; // worker lease; a crashed worker frees it after this
const ENUMERATE_CONCURRENCY = 3; // courses enumerated at once in a multi-course start
const MAX_COURSES_PER_START = 20;

// Run a promise past the response in the Supabase edge runtime (keeps the
// invocation alive). Falls back to fire-and-forget locally where EdgeRuntime is
// absent.
function background(promise: Promise<unknown>): void {
  const er = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(promise);
  else void promise;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

// Bounded-concurrency map — enumerate several courses at once without a burst.
async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = next++;
      if (idx >= items.length) return;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

interface StartBody {
  action: "start";
  connection_id?: string;
  // One course (back-compat) or several at once ("import all" / multi-select).
  canvas_course_id?: string;
  canvas_course_ids?: string[];
  // Re-check every source even when Canvas reports no newer timestamp (covers
  // syllabus/module items that carry none). Used by "Check for updates".
  force?: boolean;
}
interface CourseBody {
  action: "status";
  course_id: string;
}
// The Canvas files an import leaves out, by name, so the student can add the
// ones that matter themselves. Read from Canvas each time, nothing is saved.
interface UnreadFilesBody {
  action: "unread_files";
  course_id: string;
}
// Resume the background worker for the caller. Idempotent: no-ops if a worker
// already holds the lease. Used after start and by the client indicator to
// revive a stalled import.
interface KickBody {
  action: "kick";
}
// Read progress for every course the caller is importing (for the global
// background-import indicator), plus whether a worker is currently alive.
interface StatusAllBody {
  action: "status_all";
}
// Internal: the self-chaining background worker. Authenticated by the
// service-role key (see handlePump), NOT a user JWT.
interface PumpBody {
  action: "pump";
  user_id: string;
  lease_token: string;
}
interface UploadBody {
  action: "add_upload";
  course_id: string;
  storage_path: string;
  title: string;
  // "pdf", "image", "document" or a transcript kind; checked against upload-checks.ts.
  kind: string;
}
// Put a new copy in the place of one of the student's own files.
interface ReplaceSourceBody extends Omit<UploadBody, "action"> {
  action: "replace_source";
  source_id: string;
}
interface ProcessBody {
  action: "process";
  course_id: string;
}
interface RetryFailedBody {
  action: "retry_failed";
  course_id: string;
  /** Just these; left out, every item that couldn't be read. */
  source_ids?: string[];
}
// Remove one of the student's own uploads.
interface RemoveSourceBody {
  action: "remove_source";
  course_id: string;
  source_id: string;
  /** Even one Polya has read. Without it, as from older pages, only an unread file goes. */
  read?: boolean;
}
// Remove a course the student no longer wants from their library, along with
// everything imported for it (sources, chunks, conversations) and its files.
interface DeleteCourseBody {
  action: "delete_course";
  course_id: string;
}
interface SeedFixtureBody {
  action: "seed_fixture";
  course_name: string;
  files: Array<{
    title: string;
    origin: string;
    source_kind: string;
    content_role?: string;
    content_base64: string;
    content_type: string;
    ext: string;
  }>;
}
// Canvascope-extension import: same account, zero pairing. The extension
// enumerates the course through the student's Canvas session, uploads content
// to storage under the user's prefix, and registers it here; the ordinary
// process pump ingests it (storage_path branch, no Canvas fetch).
interface ExtensionManifestEntry {
  origin: "canvas_file" | "canvas_page" | "canvas_assignment" | "canvas_syllabus";
  source_kind: "pdf" | "html";
  canvas_id: string;
  title: string;
  module_name?: string | null;
  folder_path?: string | null;
  canvas_url?: string | null;
  size_bytes?: number | null;
  canvas_updated_at?: string | null;
  due_at?: string | null;
  content_sha256: string;
  content_role?: string;
}
interface ExtensionImportStartBody {
  action: "extension_import_start";
  canvas: {
    base_url: string;
    course_id: string;
    name: string;
    code?: string | null;
    term_name?: string | null;
  };
  manifest: ExtensionManifestEntry[];
}
interface ExtensionRegisterSourceBody {
  action: "extension_register_source";
  course_id: string;
  source: ExtensionManifestEntry & { storage_path: string };
}
// Course website import: crawl a public course site into queued sources, onto
// an existing course (course_id) or a new website-only course. `force`
// re-checks every source ("Check for updates").
interface SiteStartBody {
  action: "site_start";
  url: string;
  course_id?: string;
  force?: boolean;
}
// A course the student names and fills with their own files: no Canvas, no
// website. `request_id` is a UUID the page keeps while it retries, so a lost
// reply can't leave two copies of the course.
interface FilesStartBody {
  action: "files_start";
  name: string;
  request_id: string;
}
// Internal: the scheduled re-check of one course's website (pg_cron →
// polya_refresh_course_sites). Authenticated like the pump, not by a user.
interface SiteRefreshBody {
  action: "site_refresh";
  course_id: string;
}

type Body =
  | StartBody
  | KickBody
  | StatusAllBody
  | PumpBody
  | CourseBody
  | UnreadFilesBody
  | UploadBody
  | ProcessBody
  | RetryFailedBody
  | RemoveSourceBody
  | ReplaceSourceBody
  | DeleteCourseBody
  | SeedFixtureBody
  | ExtensionImportStartBody
  | ExtensionRegisterSourceBody
  | SiteStartBody
  | FilesStartBody
  | SiteRefreshBody;

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  // A-9: every action is a JSON POST.
  if (request.method !== "POST") {
    return json({ error: "Method not allowed.", code: "method_not_allowed" }, 405);
  }

  // The body is read before auth (the pump action authenticates differently),
  // so it's capped first: a declared or streamed body over the cap is refused
  // without buffering it (A-9). A malformed body must not fall into the
  // generic 500 catch below either (R-21).
  const parsed = await readJsonCapped<Body>(request, MAX_BODY_BYTES);
  if (!parsed.ok) {
    return parsed.status === 413
      ? json({ error: "That request is too large.", code: "too_large" }, 413)
      : json({ error: "Invalid request body.", code: "bad_request" }, 400);
  }
  const body = parsed.value;
  if (!body || typeof body !== "object") {
    return json({ error: "Invalid request body.", code: "bad_request" }, 400);
  }

  try {
    // The background worker authenticates with the service-role key, not a user
    // JWT — handle it before requireAuthUser.
    if (body.action === "pump") {
      return await handlePump(request, body);
    }
    if (body.action === "site_refresh") {
      return await handleSiteRefresh(request, body);
    }

    const user = await requireAuthUser(request);

    // A-9: hourly per-user window for every user action (fails closed).
    const rateWindow = importRateWindow(body.action);
    if (!(await claimRateLimit(service, `user:${user.id}`, rateWindow.bucket, rateWindow.limit, HOUR_SECONDS))) {
      return rateLimitedResponse({
        message: "You're doing that a lot right now. Try again in a little while.",
        headers: corsHeaders,
      });
    }

    switch (body.action) {
      case "start":
        return await handleStart(user.id, body);
      case "kick":
        return json({ kicked: await kickPump(user.id) });
      case "status":
        return await handleStatus(user.id, body.course_id);
      case "status_all":
        return await handleStatusAll(user.id);
      case "unread_files":
        return await handleUnreadFiles(user.id, body.course_id);
      case "add_upload":
        return await handleAddUpload(user.id, body, user.isAnonymous);
      case "process":
        return await handleProcess(user.id, body.course_id);
      case "retry_failed":
        return await handleRetryFailed(user.id, body.course_id, body.source_ids);
      case "remove_source":
        return await handleRemoveSource(user.id, body.course_id, body.source_id, body.read === true);
      case "replace_source":
        return await handleReplaceSource(user.id, body, user.isAnonymous);
      case "delete_course":
        return await handleDeleteCourse(user.id, body.course_id);
      case "seed_fixture":
        if (!SEED_FIXTURE_ENABLED) {
          return json({ error: "Unknown action", code: "bad_request" }, 400);
        }
        return await handleSeedFixture(user.id, body);
      case "extension_import_start":
        return await handleExtensionImportStart(user.id, body);
      case "extension_register_source":
        return await handleExtensionRegisterSource(user.id, body);
      case "site_start":
        return await handleSiteStart(user.id, body);
      case "files_start":
        return await handleFilesStart(user.id, body);
      default:
        return json({ error: "Unknown action", code: "bad_request" }, 400);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ error: error.message, code: httpErrorCode(error.status) }, error.status);
    }
    if (error instanceof StorageFullError) {
      return json(storageFullBody(error), STORAGE_FULL_STATUS);
    }
    if (error instanceof CanvasAuthError) {
      return json(
        { error: "Your Canvas access token stopped working — paste a new one.", code: "canvas_auth" },
        400,
      );
    }
    console.error("[polya-import] error:", error);
    return json({ error: "Something went wrong importing your course.", code: "internal" }, 500);
  }
});

async function handleStart(userId: string, body: StartBody): Promise<Response> {
  const connection = await loadConnectionWithToken(userId, body.connection_id, {
    source: SOURCE,
    action: "query",
    operation: "import_start",
  });
  if (!connection) {
    return json({ error: "Connect your Canvas first.", code: "no_connection" }, 404);
  }

  const canvasCourseIds = normalizeCourseIds(body);
  if (canvasCourseIds.length === 0) {
    return json({ error: "Pick at least one course to bring in.", code: "bad_request" }, 400);
  }
  // Over the Lectra storage quota nothing new could be saved, so refuse up
  // front with a storage_full 403 instead of queueing sources that would fail.
  await assertStorageRoom(service, userId, STORAGE_BUCKET, null);

  const client = new CanvasClient(connection.base_url, connection.access_token, {
    allowInsecure: ALLOW_INSECURE_CANVAS,
  });

  // Course headers (name/code/term) — one live course list for the whole batch.
  const courses = await client.listCourses();
  const metaById = new Map(courses.map((course) => [course.id, course]));

  // Enumerate the selected courses (metadata only — bytes come later, in the
  // background worker). Bounded concurrency so "import all" doesn't burst Canvas.
  const enumerated = await mapPool(canvasCourseIds, ENUMERATE_CONCURRENCY, (canvasCourseId) =>
    enumerateCourse(
      userId,
      connection,
      client,
      canvasCourseId,
      metaById.get(canvasCourseId),
      Boolean(body.force),
    ).catch((err) => {
      console.error(
        `[polya-import] enumerate ${canvasCourseId} failed:`,
        err instanceof Error ? err.message : err,
      );
      return null;
    }),
  );
  const ok = enumerated.filter((r): r is EnumeratedResult => r !== null);
  if (ok.length === 0) {
    return json({ error: "Couldn't start the import.", code: "internal" }, 500);
  }

  // Hand processing to the self-chaining background worker and return right away
  // so the student can start studying (here or in another course) while the rest
  // imports. The worker keeps going even if this tab closes.
  await kickPump(userId);

  const single = canvasCourseIds.length === 1 ? ok[0] : null;
  return json({
    courses: ok,
    // Back-compat single-course fields (older client + "check for updates").
    course_id: single?.course_id,
    source_count: single?.source_count,
    queued: single?.queued,
    refreshed: single?.refreshed,
    progress: single ? await countProgress(userId, single.course_id) : undefined,
  });
}

interface EnumeratedResult {
  course_id: string;
  canvas_course_id: string;
  name: string;
  source_count: number;
  queued: number;
  refreshed: number;
}

function normalizeCourseIds(body: StartBody): string[] {
  const raw = body.canvas_course_ids ?? (body.canvas_course_id ? [body.canvas_course_id] : []);
  return Array.from(
    new Set(raw.map((id) => String(id)).filter((id) => id.length > 0)),
  ).slice(0, MAX_COURSES_PER_START);
}

// Enumerate one course into queued sources and reconcile against what's already
// imported (insert new, re-queue changed, patch cheap metadata). Does NOT fetch
// bytes — the background worker does that. Returns per-course counts. Throws on a
// hard failure so the caller can drop just this course from the batch.
async function enumerateCourse(
  userId: string,
  connection: { id: string; base_url: string },
  client: CanvasClient,
  courseId: string,
  meta: { name?: string; code?: string | null; termName?: string | null } | undefined,
  force: boolean,
): Promise<EnumeratedResult> {
  const { data: courseRow, error: courseError } = await service
    .from("polya_courses")
    .upsert(
      {
        user_id: userId,
        connection_id: connection.id,
        canvas_course_id: courseId,
        name: meta?.name ?? `Course ${courseId}`,
        code: meta?.code ?? null,
        term_name: meta?.termName ?? null,
        import_status: "importing",
      },
      { onConflict: "user_id,canvas_course_id" },
    )
    .select("id")
    .single();

  if (courseError || !courseRow) {
    throw new Error(`course upsert failed: ${courseError?.message}`);
  }
  const polyaCourseId = courseRow.id as string;

  // Enumerate sources concurrently (metadata only — bytes come during process).
  // Module items are included because some courses hide the flat /pages and
  // /files index APIs from students and push everything through Modules; the
  // per-enumerator catch logs (not swallows silently) so a lockout is visible.
  const [files, pages, assignments, syllabusText, moduleItems, mediaEntries] = await Promise.all([
    client.listFiles(courseId).catch((e) => warnEmpty("listFiles", e)),
    client.listPages(courseId).catch((e) => warnEmpty("listPages", e)),
    client.listAssignments(courseId).catch((e) => warnEmpty("listAssignments", e)),
    client.getCourseSyllabusText(courseId).catch((e) => {
      console.warn("[polya-import] getCourseSyllabusText failed:", e instanceof Error ? e.message : e);
      return null;
    }),
    client.listModuleItems(courseId).catch((e) => warnEmpty("listModuleItems", e)),
    enumerateMediaEntries(client, courseId).catch((e) => warnEmpty("enumerateMedia", e)),
  ]);

  // Diagnostic: log which nav tabs the student token can see so a "pages/files
  // missing" report is traceable to a hidden tab (best-effort; never fatal).
  const hiddenTabs = await client
    .listTabs(courseId)
    .then((tabs) => tabs.filter((t) => t.hidden || t.type === "external").map((t) => t.id))
    .catch(() => [] as string[]);

  const sources: EnumeratedSource[] = [];
  const addSource = (
    row:
      & Pick<EnumeratedSource, "origin" | "source_kind" | "canvas_id" | "title" | "canvas_url" | "content_role">
      & Partial<EnumeratedSource>,
  ) =>
    sources.push({
      user_id: userId,
      course_id: polyaCourseId,
      module_name: null,
      folder_path: null,
      size_bytes: null,
      canvas_updated_at: null,
      due_at: null,
      status: "queued",
      ...row,
    });

  for (const entry of mediaEntries) {
    addSource({
      origin: "canvas_media",
      // Provisional; the fetch stage overwrites it with the real transcript
      // format (routing is by origin, so this never mis-routes).
      source_kind: "transcript_txt",
      canvas_id: entry.entryId,
      title: entry.title,
      module_name: "Lecture videos",
      canvas_url: entry.canvasUrl,
      content_role: "material",
      canvas_updated_at: entry.updatedAt,
    });
  }

  for (const file of files) {
    if (!file.isPdf) continue;
    addSource({
      origin: "canvas_file",
      source_kind: "pdf",
      canvas_id: file.fileId,
      title: file.title,
      module_name: file.moduleName,
      folder_path: file.folderPath || null,
      canvas_url: file.downloadUrl,
      content_role: classifyContentRole({
        origin: "canvas_file",
        title: file.title,
        folderPath: file.folderPath,
        moduleName: file.moduleName,
      }),
      size_bytes: file.sizeBytes,
      canvas_updated_at: file.updatedAt,
    });
  }

  for (const page of pages) {
    addSource({
      origin: "canvas_page",
      source_kind: "html",
      canvas_id: page.urlSlug,
      title: page.title,
      canvas_url: page.htmlUrl,
      content_role: "material",
      canvas_updated_at: page.updatedAt,
    });
  }

  for (const assignment of assignments) {
    if (!assignment.descriptionHtml) continue; // nothing to index
    addSource({
      origin: "canvas_assignment",
      source_kind: "html",
      canvas_id: assignment.assignmentId,
      title: assignment.title,
      canvas_url: assignment.htmlUrl,
      content_role: "assignment",
      canvas_updated_at: assignment.updatedAt,
      due_at: assignment.dueAt ?? null,
    });
  }

  if (syllabusText) {
    addSource({
      origin: "canvas_syllabus",
      source_kind: "html",
      canvas_id: "syllabus",
      title: "Course syllabus",
      canvas_url: `${connection.base_url}/courses/${courseId}/assignments/syllabus`,
      content_role: "syllabus",
    });
  }

  // Recover Pages and Files that the flat index APIs hid, from module items.
  const seen = new Set(sources.map((s) => `${s.origin}:${s.canvas_id ?? ""}`));

  for (const item of moduleItems) {
    if (item.type !== "Page" || !item.pageUrl) continue;
    const key = `canvas_page:${item.pageUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    addSource({
      origin: "canvas_page",
      source_kind: "html",
      canvas_id: item.pageUrl,
      title: item.title || item.pageUrl,
      module_name: item.moduleName,
      canvas_url: item.htmlUrl,
      content_role: "material",
    });
  }

  // Lecture videos linked as a module item (ExternalUrl/ExternalTool pointing at
  // a Kaltura entry) — queue them as media sources; the fetch stage resolves the
  // title and transcript.
  for (const item of moduleItems) {
    if (!item.externalUrl) continue;
    const [entryId] = extractKalturaEntryIds(item.externalUrl);
    if (!entryId) continue;
    const key = `canvas_media:${entryId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    addSource({
      origin: "canvas_media",
      source_kind: "transcript_txt",
      canvas_id: entryId,
      title: item.title || "Lecture video",
      module_name: item.moduleName ?? "Lecture videos",
      canvas_url: item.htmlUrl ?? item.externalUrl,
      content_role: "material",
    });
  }

  // Files attached directly to modules (not via a page): resolve metadata to
  // keep only PDFs, bounded so enumeration stays quick. Page-embedded files are
  // discovered later, lazily, while each page is processed.
  const moduleFileMeta = new Map(
    moduleItems
      .filter((item) => item.type === "File" && item.fileId)
      .map((item) => [item.fileId as string, { title: item.title, moduleName: item.moduleName }]),
  );
  const listed = new Set(files.map((file) => file.fileId));
  const moduleFileIds = Array.from(moduleFileMeta.keys()).filter((id) => !listed.has(id));
  for (const meta of await resolveModuleFiles(client, courseId, moduleFileIds)) {
    if (!meta.isPdf) continue;
    const key = `canvas_file:${meta.fileId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const extra = moduleFileMeta.get(meta.fileId);
    addSource({
      origin: "canvas_file",
      source_kind: "pdf",
      canvas_id: meta.fileId,
      title: extra?.title || meta.title,
      module_name: extra?.moduleName ?? null,
      canvas_url: meta.downloadUrl,
      content_role: classifyContentRole({
        origin: "canvas_file",
        title: meta.title,
        moduleName: extra?.moduleName,
      }),
      size_bytes: meta.sizeBytes,
    });
  }

  // Counts only (no content/token) — confirms which enumeration paths a course
  // exposes to a student token, so a "pages/files missing" report is diagnosable.
  console.log(
    `[polya-import] course ${courseId} enumerated:`,
    JSON.stringify({
      flat_files: files.length,
      flat_pages: pages.length,
      assignments: assignments.length,
      module_items: moduleItems.length,
      media_entries: mediaEntries.length,
      hidden_or_external_tabs: hiddenTabs,
      queued_total: sources.length,
    }),
  );

  // Diff against what's already imported: brand-new sources are queued, sources
  // whose Canvas copy looks newer are re-queued for a hash-checked refresh, and
  // cheap metadata (title, due date) is kept current on unchanged rows.
  const { data: existingRows, error: existingError } = await service
    .from("polya_sources")
    .select("id, origin, canvas_id, canvas_updated_at, status, due_at, title, canvas_url")
    .eq("user_id", userId)
    .eq("course_id", polyaCourseId);
  if (existingError) throw new Error(`existing sources lookup failed: ${existingError.message}`);
  const diff = diffSources(sources, (existingRows ?? []) as ExistingSourceRow[], force);
  await applySourceDiff(diff);

  console.log(
    `[polya-import] course ${courseId} diff:`,
    JSON.stringify({
      inserted: diff.toInsert.length,
      refreshed: diff.toRefresh.length,
      patched: diff.toPatch.length,
    }),
  );

  return {
    course_id: polyaCourseId,
    canvas_course_id: courseId,
    name: meta?.name ?? `Course ${courseId}`,
    source_count: sources.length,
    queued: diff.toInsert.length,
    refreshed: diff.toRefresh.length,
  };
}

// Write an enumeration diff: insert new sources, re-queue changed ones, patch
// cheap metadata on the rest.
async function applySourceDiff(diff: ReturnType<typeof diffSources>): Promise<void> {
  if (diff.toInsert.length > 0) {
    // ignoreDuplicates kept as a race guard (two concurrent starts).
    const { error: insertError } = await service
      .from("polya_sources")
      .upsert(diff.toInsert, {
        onConflict: "user_id,course_id,origin,canvas_id",
        ignoreDuplicates: true,
      });
    if (insertError) {
      throw new Error(`source insert failed: ${insertError.message}`);
    }
  }
  for (const { id, patch } of [...diff.toRefresh, ...diff.toPatch]) {
    const { error: patchError } = await service.from("polya_sources").update(patch).eq("id", id);
    if (patchError) {
      console.error(`[polya-import] source patch failed for ${id}:`, patchError.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Course website import
//
// Crawls the site's pages (course-site.ts) and queues them, the PDFs it hosts,
// and the Google files it links; the background worker fetches each one
// (web-sources.ts). Re-running it diffs like a Canvas re-import. Website-only
// courses are keyed `site:<start url>` in canvas_course_id so they stay unique
// per student without colliding with Canvas ids.
// ---------------------------------------------------------------------------
const SITE_COURSE_PREFIX = "site:";
// The crawl runs inside the student's request; past this it stops starting
// pages and imports what it found (a slow or huge site can't time it out).
const SITE_CRAWL_BUDGET_MS = 45_000;

// The start host's DNS answers, so a public-looking name can't point the
// crawl at a private address. Empty when the runtime can't resolve.
async function resolveHost(hostname: string): Promise<string[]> {
  const out: string[] = [];
  for (const type of ["A", "AAAA"] as const) {
    try {
      out.push(...(await Deno.resolveDns(hostname, type)));
    } catch {
      // no records of this type, or DNS lookups aren't available here
    }
  }
  return out;
}

// robots.txt for the site's origin: rules when there are some, allow-all when
// there's no file, null when the site is failing (RFC 9309: don't crawl then).
async function loadRobots(origin: string): Promise<RobotsRules | null> {
  try {
    const response = await fetchPublic(fetch, `${origin}/robots.txt`, {
      maxBytes: 512 * 1024,
      accept: "text/plain",
      timeoutMs: 10_000,
    });
    if (response.status === 200) return parseRobotsTxt(new TextDecoder().decode(response.bytes));
    return ALLOW_ALL_ROBOTS;
  } catch {
    return null; // 5xx, 429 or unreachable
  }
}

async function fetchSiteHtml(url: string): Promise<{ url: string; html: string } | null> {
  const response = await fetchPublic(fetch, url, {
    maxBytes: MAX_HTML_BYTES,
    accept: "text/html,application/xhtml+xml",
  }).catch(() => null);
  if (!response || response.status !== 200 || !/html/.test(response.contentType)) return null;
  return { url: response.url, html: new TextDecoder().decode(response.bytes) };
}

/** A reason the site can't be imported, worded for the student. */
class SiteImportRefusal extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "SiteImportRefusal";
    this.code = code;
  }
}

interface SiteImportResult {
  courseId: string;
  sourceCount: number;
  queued: number;
  refreshed: number;
}

async function importCourseSite(
  userId: string,
  startUrl: string,
  courseId: string | null,
  mode: SiteImportMode,
): Promise<SiteImportResult> {
  const start = new URL(startUrl);
  try {
    await assertPublicHost(start.hostname, resolveHost);
  } catch {
    throw new SiteImportRefusal("That address points somewhere Polya can't open.", "bad_request");
  }
  const robots = await loadRobots(start.origin);
  if (!robots) {
    throw new SiteImportRefusal(
      "That website isn't answering right now. Try again in a little while.",
      "site_unreachable",
    );
  }
  if (!robotsAllows(robots, start.pathname)) {
    throw new SiteImportRefusal(
      "That website asks tools like Polya not to read it, so it can't be added.",
      "site_blocked",
    );
  }

  let crawl: SiteCrawl;
  try {
    crawl = await crawlCourseSite(startUrl, fetchSiteHtml, {
      deadline: Date.now() + SITE_CRAWL_BUDGET_MS,
      allows: (url) => {
        const target = new URL(url);
        return robotsAllows(robots, `${target.pathname}${target.search}`);
      },
    });
  } catch (error) {
    if (error instanceof SiteUnreachableError) {
      throw new SiteImportRefusal(
        "We couldn't open that website. Check the address and try again.",
        "site_unreachable",
      );
    }
    throw error;
  }

  const checkedAt = new Date().toISOString();
  if (courseId) {
    const { error } = await service
      .from("polya_courses")
      .update({ site_url: startUrl, site_checked_at: checkedAt })
      .eq("id", courseId)
      .eq("user_id", userId);
    if (error) throw new Error(`course update failed: ${error.message}`);
  } else {
    const { data, error } = await service
      .from("polya_courses")
      .upsert(
        {
          user_id: userId,
          canvas_course_id: `${SITE_COURSE_PREFIX}${startUrl}`,
          name: crawl.courseName ?? start.host,
          site_url: startUrl,
          site_checked_at: checkedAt,
        },
        { onConflict: "user_id,canvas_course_id" },
      )
      .select("id")
      .single();
    if (error || !data) throw new Error(`course upsert failed: ${error?.message}`);
    courseId = data.id as string;
  }

  const sources = planSiteSources(crawl, userId, courseId);
  const { data: existingRows, error: existingError } = await service
    .from("polya_sources")
    .select("id, origin, canvas_id, canvas_updated_at, status, due_at, title, canvas_url")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .in("origin", Array.from(WEB_ORIGINS));
  if (existingError) throw new Error(`existing sources lookup failed: ${existingError.message}`);
  const diff = diffSiteSources(sources, (existingRows ?? []) as ExistingSourceRow[], mode, startUrl);

  const changed = diff.toInsert.length + diff.toRefresh.length;
  if (changed > 0) {
    // Only when something changed: a check that found nothing mustn't leave
    // the course "importing". Before queueing, so a check that stops partway
    // leaves the course importing (the sweep finishes it) rather than queued
    // pages in a complete course.
    await markImporting(userId, courseId);
  }
  await applySourceDiff(diff);

  // Counts only (no content), like the Canvas enumeration log.
  console.log(
    `[polya-import] site ${start.host} enumerated (${mode}):`,
    JSON.stringify({
      pages: crawl.pages.length,
      hosted_files: crawl.files.length,
      google_files: crawl.googleFiles.length,
      notebooks: crawl.notebooks.length,
      truncated: crawl.truncated,
      queued_total: sources.length,
      inserted: diff.toInsert.length,
      refreshed: diff.toRefresh.length,
      patched: diff.toPatch.length,
    }),
  );

  return { courseId, sourceCount: sources.length, queued: diff.toInsert.length, refreshed: diff.toRefresh.length };
}

async function handleSiteStart(userId: string, body: SiteStartBody): Promise<Response> {
  let startUrl: string;
  try {
    startUrl = normalizeSiteUrl(String(body.url ?? ""));
  } catch (error) {
    if (error instanceof SiteUrlError) return json({ error: error.message, code: "bad_request" }, 400);
    throw error;
  }
  if (body.course_id) await assertCourseOwned(userId, body.course_id);
  await assertStorageRoom(service, userId, STORAGE_BUCKET, null);

  let result: SiteImportResult;
  try {
    result = await importCourseSite(userId, startUrl, body.course_id ?? null, body.force ? "force" : "new");
  } catch (error) {
    if (error instanceof SiteImportRefusal) return json({ error: error.message, code: error.code }, 400);
    throw error;
  }

  if (result.queued + result.refreshed > 0) await kickPump(userId);
  return json({
    course_id: result.courseId,
    site_url: startUrl,
    source_count: result.sourceCount,
    queued: result.queued,
    refreshed: result.refreshed,
    progress: await countProgress(userId, result.courseId),
  });
}

// Scheduled re-check of one course's website. Same credentials as the pump
// (service-role key or the pump secret, never a user JWT); returns at once and
// re-checks in the background, since pg_net doesn't wait for the crawl.
async function handleSiteRefresh(request: Request, body: SiteRefreshBody): Promise<Response> {
  const [serviceKeyOk, pumpSecretOk] = await Promise.all([
    secretMatches(bearerToken(request), SERVICE_ROLE_KEY),
    secretMatches(request.headers.get("x-polya-pump-secret"), PUMP_SECRET),
  ]);
  if (!serviceKeyOk && !pumpSecretOk) {
    return json({ error: "Not authorized.", code: "forbidden" }, 403);
  }
  if (typeof body.course_id !== "string" || !body.course_id) {
    return json({ error: "Missing course.", code: "bad_request" }, 400);
  }
  background(refreshCourseSite(body.course_id));
  return json({ ok: true });
}

async function refreshCourseSite(courseId: string): Promise<void> {
  try {
    const { data: course } = await service
      .from("polya_courses")
      .select("user_id, site_url")
      .eq("id", courseId)
      .maybeSingle();
    if (!course?.site_url) return;
    const userId = course.user_id as string;
    const result = await importCourseSite(userId, course.site_url as string, courseId, "auto");
    if (result.queued + result.refreshed > 0) await kickPump(userId);
  } catch (error) {
    // A site that's down today is checked again on a later run.
    console.warn(
      `[polya-import] scheduled site check ${courseId} skipped:`,
      error instanceof Error ? error.message : error,
    );
  }
}

// The worker only finishes courses that are "importing", so every path that
// queues work sets it first: a course left importing with nothing queued is
// completed by the sweeper, while queued work in an idle one never would be.
async function markImporting(userId: string, courseId: string): Promise<void> {
  const { error } = await service
    .from("polya_courses")
    .update({ import_status: "importing" })
    .eq("id", courseId)
    .eq("user_id", userId);
  if (error) throw new Error(`course status update failed: ${error.message}`);
}

async function handleStatus(userId: string, courseId: string): Promise<Response> {
  const progress = await countProgress(userId, courseId);
  const { data: sources } = await service
    .from("polya_sources")
    .select("id, title, origin, source_kind, module_name, status, error, page_count, chunks_embedded")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .order("created_at", { ascending: true });

  return json({ course_id: courseId, progress, sources: sources ?? [] });
}

// Files-only courses are keyed `files:<request id>` in canvas_course_id, so they
// can't collide with a Canvas id or a website course.
const FILES_COURSE_PREFIX = "files:";
const REQUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function handleFilesStart(userId: string, body: FilesStartBody): Promise<Response> {
  const name = cleanCourseName(body.name);
  if (!name) return json({ error: "Give your course a name.", code: "bad_request" }, 400);
  if (typeof body.request_id !== "string" || !REQUEST_ID_RE.test(body.request_id)) {
    return json({ error: "Invalid request body.", code: "bad_request" }, 400);
  }
  const { data, error } = await service
    .from("polya_courses")
    .upsert(
      { user_id: userId, canvas_course_id: `${FILES_COURSE_PREFIX}${body.request_id}`, name },
      { onConflict: "user_id,canvas_course_id" },
    )
    .select("id")
    .single();
  if (error || !data) {
    console.error("[polya-import] files_start failed:", error?.message);
    return json({ error: "We couldn't create your course. Try again.", code: "internal" }, 500);
  }
  return json({ course_id: data.id });
}

// The client uploaded the file to storage under its own uid prefix. The ids,
// kind, path and title all come from the client, so check each before a
// service-role write.
async function checkedUpload(userId: string, body: Omit<UploadBody, "action">, isAnonymous: boolean) {
  const spec = uploadSpecFor(body.kind);
  if (!spec) {
    throw new HttpError("That kind of file can't be added.", 400);
  }
  // Photos need a real account, not an anonymous session.
  if (spec.sourceKind === "image" && isAnonymous) {
    throw new HttpError(PHOTOS_NEED_ACCOUNT_MESSAGE, 401);
  }
  await assertCourseOwned(userId, body.course_id);
  assertUserStoragePath(userId, body.storage_path);
  if (!isValidUploadPath(userId, body.storage_path, spec)) {
    throw new HttpError("That file isn't available.", 400);
  }
  const title = cleanUploadTitle(body.title);
  if (!title) {
    throw new HttpError("That file needs a name.", 400);
  }
  // The stored size, not the client's claim: the pump runs large PDFs one at a
  // time, and only when it knows the size before the first full read.
  const sizeBytes = await storedObjectSize(body.storage_path);
  if (sizeBytes === null) {
    throw new HttpError("We couldn't find that upload. Try adding it again.", 400);
  }
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    throw new HttpError(UPLOAD_TOO_LARGE_MESSAGE, 413);
  }
  if (isDocumentText({ origin: spec.origin, source_kind: spec.sourceKind }) && sizeBytes > MAX_DOCUMENT_BYTES) {
    throw new HttpError(DOCUMENT_TOO_LONG_MESSAGE, 413);
  }
  if (spec.sourceKind === "image" && sizeBytes > MAX_IMAGE_UPLOAD_BYTES) {
    throw new HttpError(IMAGE_TOO_LARGE_MESSAGE, 413);
  }
  return {
    origin: spec.origin,
    source_kind: spec.sourceKind,
    title,
    storage_path: body.storage_path,
    size_bytes: sizeBytes,
    // An uploaded "hw3_sols.pdf" is still an answer key, closed in Guided and Practice.
    content_role: spec.origin === "upload_file" ? classifyContentRole({ title }) : "material",
    status: "queued",
  };
}

// Registers the upload as a queued source for the process pump to pick up.
async function handleAddUpload(userId: string, body: UploadBody, isAnonymous: boolean): Promise<Response> {
  const upload = await checkedUpload(userId, body, isAnonymous);
  await markImporting(userId, body.course_id);
  const { data, error } = await service
    .from("polya_sources")
    .insert({ user_id: userId, course_id: body.course_id, canvas_id: null, ...upload })
    .select("id")
    .single();

  if (error || !data) {
    console.error("[polya-import] add_upload failed:", error?.message);
    const message = upload.origin === "upload_file" ? "Couldn't add that file." : "Couldn't add that transcript.";
    return json({ error: message, code: "internal" }, 500);
  }
  await kickPump(userId); // process the upload in the background
  return json({ source_id: data.id });
}

const UNREAD_FILES_MAX = 200;

async function handleUnreadFiles(userId: string, courseId: string): Promise<Response> {
  await assertCourseOwned(userId, courseId);
  const { data: course, error } = await service
    .from("polya_courses")
    .select("connection_id, canvas_course_id")
    .eq("id", courseId)
    .eq("user_id", userId)
    .single();
  if (error) throw new Error(`course lookup failed: ${error.message}`);
  // Without its own connection (an extension import), another school's token
  // must not be tried on this course's id.
  const connection = course.connection_id
    ? await loadConnectionWithToken(userId, course.connection_id, {
      source: SOURCE,
      action: "query",
      operation: "import_unread",
    })
    : null;
  if (!connection) {
    return json({ error: "Connect your Canvas first.", code: "no_connection" }, 404);
  }
  const canvasId = String(course.canvas_course_id);
  const client = new CanvasClient(connection.base_url, connection.access_token, {
    allowInsecure: ALLOW_INSECURE_CANVAS,
  });
  // Many schools hide one list or the other from students. Only when neither
  // opens is there no answer.
  const failed: unknown[] = [];
  const [files, moduleItems] = await Promise.all([
    client.listFiles(canvasId).catch((error) => (failed.push(error), [])),
    client.listModuleItems(canvasId).catch((error) => (failed.push(error), [])),
  ]);
  if (failed.length === 2) throw failed[0];

  const listed = new Set(files.map((file) => file.fileId));
  const modules = new Map(moduleItems.flatMap((item) =>
    item.type === "File" && item.fileId && !listed.has(item.fileId) ? [[item.fileId, item.moduleName]] : []));
  const fromModules = await resolveModuleFiles(client, canvasId, [...modules.keys()]);
  const unread = [
    ...files,
    ...fromModules.map((meta) => ({ ...meta, moduleName: modules.get(meta.fileId) ?? null })),
  ].filter((file) => !file.isPdf);
  // A course's Files hold the pictures from its pages. One placed in a module
  // was put there to be opened, so it's named with the rest.
  const named = unread.filter((file) => !file.isPicture || file.moduleName);
  return json({
    total: named.length,
    pictures: unread.length - named.length,
    files: named.slice(0, UNREAD_FILES_MAX).map((file) => ({
      id: file.fileId,
      title: file.title,
      module_name: file.moduleName,
      url: `${client.baseUrl}/courses/${canvasId}/files/${file.fileId}`,
    })),
  });
}

async function storedObjectSize(storagePath: string): Promise<number | null> {
  const slash = storagePath.lastIndexOf("/");
  const name = storagePath.slice(slash + 1);
  const { data, error } = await service.storage
    .from(STORAGE_BUCKET)
    .list(storagePath.slice(0, slash), { search: name, limit: 2 });
  if (error) {
    console.error("[polya-import] add_upload size lookup failed:", error.message);
    return null;
  }
  const size = (data ?? []).find((object) => object.name === name)?.metadata?.size;
  return typeof size === "number" ? size : null;
}

// One bounded pump step: advance a single source, then report progress.
async function handleProcess(userId: string, courseId: string): Promise<Response> {
  // The course's own school, not just any the student connected. May be null
  // for fixture/upload-only courses.
  const connection = await loadCourseConnection(userId, courseId, "import_process");
  const result = await processOneStep(userId, courseId, connection);
  const progress = await countProgress(userId, courseId);
  return json({ ...result, progress });
}

// ---------------------------------------------------------------------------
// Background import worker (pump)
//
// `start`/`kick` acquire a per-user lease and fire a `pump` invocation; each
// pump drains a batch, renews the lease, and re-invokes itself (self-fetch)
// until the queue empties — so imports finish server-side without the client
// looping, and keep going after the tab closes. Correctness (no double-process)
// comes from the per-row `for update skip locked` claim lease, not this worker
// lease, so a stray second worker is harmless.
// ---------------------------------------------------------------------------

// Kick the worker for this user. Idempotent: returns false if a worker already
// holds the lease (it picks up newly-queued work on its next cycle).
async function kickPump(userId: string): Promise<boolean> {
  const token = await acquireLease(userId);
  if (!token) return false;
  const ok = await selfInvokePump(userId, token);
  if (!ok) {
    // Couldn't reach the worker — drop the lease so a later kick can retry
    // instead of waiting out the TTL.
    await releaseLease(userId);
    return false;
  }
  return true;
}

// Internal worker entrypoint. Authenticated by the service-role key (used by the
// self-invoke chain) OR the pump secret in a header (used by the pg_cron
// sweeper) — never a user JWT. The browser holds neither. Returns immediately;
// the drain loop runs as a background task so the trigger doesn't block.
async function handlePump(request: Request, body: PumpBody): Promise<Response> {
  // Constant-time compares (A-9); an unset expected secret never matches.
  const [serviceKeyOk, pumpSecretOk] = await Promise.all([
    secretMatches(bearerToken(request), SERVICE_ROLE_KEY),
    secretMatches(request.headers.get("x-polya-pump-secret"), PUMP_SECRET),
  ]);
  const authorized = serviceKeyOk || pumpSecretOk;
  if (!authorized) {
    return json({ error: "Not authorized.", code: "forbidden" }, 403);
  }
  if (!body.user_id || !body.lease_token) {
    return json({ error: "Missing worker parameters.", code: "bad_request" }, 400);
  }
  background(runPump(body.user_id, body.lease_token));
  return json({ ok: true });
}

async function acquireLease(userId: string): Promise<string | null> {
  const { data, error } = await service.rpc("polya_acquire_import_lease", {
    p_user_id: userId,
    p_ttl_seconds: LEASE_TTL_SECONDS,
  });
  if (error) {
    console.error("[polya-import] acquire lease failed:", error.message);
    return null;
  }
  return (data as string | null) ?? null;
}

async function renewLease(userId: string, token: string): Promise<boolean> {
  const { data, error } = await service.rpc("polya_renew_import_lease", {
    p_user_id: userId,
    p_token: token,
    p_ttl_seconds: LEASE_TTL_SECONDS,
  });
  if (error) {
    console.error("[polya-import] renew lease failed:", error.message);
    return false;
  }
  return data === true;
}

async function releaseLease(userId: string): Promise<void> {
  const { error } = await service.rpc("polya_release_import_lease", { p_user_id: userId });
  if (error) console.error("[polya-import] release lease failed:", error.message);
}

// Fire a fresh pump invocation (initial kick or hand-off at the budget). Returns
// whether the worker acknowledged.
async function selfInvokePump(userId: string, token: string): Promise<boolean> {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    console.error("[polya-import] cannot self-invoke pump: missing SUPABASE_URL / service key");
    return false;
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/polya-import`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ action: "pump", user_id: userId, lease_token: token }),
    });
    return res.ok;
  } catch (err) {
    console.error(
      "[polya-import] pump self-invoke failed:",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

// Pass the lease to a fresh invocation. If the hand-off can't reach the worker,
// drop the lease so the next client kick or cron sweep restarts the import at
// once, instead of every source waiting out the lease TTL behind a dead worker.
async function handOffPump(userId: string, token: string): Promise<void> {
  if (await selfInvokePump(userId, token)) return;
  console.error("[polya-import] pump hand-off failed; releasing lease for a re-kick");
  await releaseLease(userId);
}

// Drain queued sources across ALL of the user's importing courses until the
// queue empties or the wall budget is hit (then hand off to a fresh invocation).
async function runPump(userId: string, token: string): Promise<void> {
  const deadline = Date.now() + PUMP_BUDGET_MS;
  const connByCourse = new Map<string, Promise<Connection | null>>();
  // Shared across this invocation so lecture videos from the same course reuse
  // one media session instead of re-running the LTI dance per entry.
  const ctx = newAdvanceContext();

  try {
    while (true) {
      if (!(await renewLease(userId, token))) return; // superseded by a newer worker

      const { data: claimed, error } = await service
        .rpc("polya_claim_import_batch", {
          p_user_id: userId,
          p_course_id: null,
          p_limit: PUMP_BATCH,
        })
        .select(SOURCE_COLUMNS);
      if (error) {
        console.error("[polya-import] pump claim failed:", error.message);
        return;
      }
      const sources = (claimed ?? []) as SourceRow[];

      if (sources.length > 0) {
        // Large PDFs are parsed twice per batch (page count, then text) and
        // each parse holds the whole file; three at once is over the 250 MB
        // isolate limit, so they go one at a time after the small ones.
        const advanceOne = async (source: SourceRow) => {
          // Course-website sources never need the Canvas token.
          let connection: Connection | null = null;
          if (!WEB_ORIGINS.has(source.origin)) {
            try {
              connection = await resolveConnection(userId, source, connByCourse);
            } catch (err) {
              // The source keeps its lease and is claimed again once it runs out.
              console.error(
                `[polya-import] connection for ${source.id} unavailable:`,
                err instanceof Error ? err.message : err,
              );
              return;
            }
          }
          await advanceClaimedSource(source, connection, ctx);
        };
        // A web PDF's size is unknown until its first fetch, so it counts as
        // large until then.
        const large = sources.filter((source) =>
          (source.size_bytes ?? 0) > LARGE_PDF_BYTES ||
          (source.size_bytes == null && source.source_kind === "pdf" && WEB_ORIGINS.has(source.origin))
        );
        await Promise.all(sources.filter((source) => !large.includes(source)).map(advanceOne));
        for (const source of large) await advanceOne(source);
        // A PDF cycle spends most of an invocation's CPU allowance, so hand off
        // right after it rather than at the wall budget (pump-plan.ts).
        if (nextPumpMove(sources, Date.now(), deadline) === "handoff") {
          await handOffPump(userId, token);
          return;
        }
        continue;
      }

      // Nothing claimable: finalize done courses, and find how long until a
      // backing-off source is claimable again (null = everything is finished).
      const wait = await finalizeAndComputeWait(userId);
      if (wait === null) {
        await releaseLease(userId);
        return;
      }
      if (wait >= PARK_MS) {
        // Everything pending is deep in backoff (e.g. a daily quota). Park —
        // otherwise the hand-off below would chain idle invocations for hours.
        await releaseLease(userId);
        return;
      }
      const idle = idleMove(wait, deadline - Date.now());
      await sleep(idle.sleepMs);
      if (idle.then === "handoff") {
        await handOffPump(userId, token);
        return;
      }
    }
  } catch (err) {
    console.error("[polya-import] pump error:", err instanceof Error ? err.message : err);
    // Leave the lease to expire; the client indicator re-kicks on a stall.
  }
}

// Resolve (and cache) the Canvas connection for a source's course. Sources whose
// bytes are already in storage (fixtures/uploads/extension) don't need one.
// The cache holds the pending load, so sources of one course advanced in the
// same batch share a single token decrypt (and a single audit row).
function resolveConnection(
  userId: string,
  source: SourceRow,
  cache: Map<string, Promise<Connection | null>>,
): Promise<Connection | null> {
  let pending = cache.get(source.course_id);
  if (!pending) {
    pending = loadCourseConnection(userId, source.course_id, "import_pump");
    cache.set(source.course_id, pending);
    // A failed load is tried again for the next batch.
    pending.catch(() => cache.delete(source.course_id));
  }
  return pending;
}

async function loadCourseConnection(
  userId: string,
  courseId: string,
  operation: "import_pump" | "import_process",
): Promise<Connection | null> {
  const { data: course, error } = await service
    .from("polya_courses")
    .select("connection_id")
    .eq("id", courseId)
    .eq("user_id", userId)
    .maybeSingle();
  // Guessing would send one school's token to another school's Canvas.
  if (error) throw new Error(`course connection lookup failed: ${error.message}`);
  const connectionId = (course?.connection_id as string | null) ?? undefined;
  const loaded = await loadConnectionWithToken(userId, connectionId, {
    source: SOURCE,
    action: "query",
    operation,
  });
  return loaded
    ? {
        base_url: loaded.base_url,
        access_token: loaded.access_token,
        allow_insecure: ALLOW_INSECURE_CANVAS,
      }
    : null;
}

// Mark every importing course whose work is done as complete (emits the
// completion event), and return the shortest delay until a still-pending source
// is claimable again — or null when nothing is left to do for the user.
async function finalizeAndComputeWait(userId: string): Promise<number | null> {
  const { data: courses, error } = await service
    .from("polya_courses")
    .select("id")
    .eq("user_id", userId)
    .eq("import_status", "importing");
  if (error) throw new Error(`importing courses lookup failed: ${error.message}`);
  const importing = (courses ?? []).map((c) => c.id as string);
  if (importing.length === 0) return null;

  let soonest: number | null = null;
  for (const courseId of importing) {
    const res = await finishOrWait(userId, courseId);
    if (!res.done) {
      // Prefer the uncapped wait so long backoffs park the worker instead of
      // being clamped to the lease window and spinning.
      const w = res.next_work_in_ms ?? 1500;
      soonest = soonest === null ? w : Math.min(soonest, w);
    }
  }
  return soonest;
}

// Progress for every course the caller is importing, plus whether a worker is
// currently alive — the client indicator polls this and re-kicks on a stall.
async function handleStatusAll(userId: string): Promise<Response> {
  const { data: courses } = await service
    .from("polya_courses")
    .select("id, name, import_status")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  const importing = (courses ?? []).filter((c) => c.import_status === "importing");
  const out: Array<{ course_id: string; name: string; progress: Progress }> = [];
  for (const course of importing) {
    out.push({
      course_id: course.id as string,
      name: course.name as string,
      progress: await countProgress(userId, course.id as string),
    });
  }

  const { data: job } = await service
    .from("polya_import_jobs")
    .select("status, leased_until")
    .eq("user_id", userId)
    .maybeSingle();
  const workerAlive = Boolean(
    job &&
      job.status === "running" &&
      job.leased_until &&
      new Date(job.leased_until as string).getTime() > Date.now(),
  );

  return json({ courses: out, worker_alive: workerAlive });
}

// Re-queue everything that was skipped/failed (or needs OCR) so a fresh pass can
// pick it up — e.g. after enabling Gemini billing or a transient outage clears.
// What was saved stays searchable until the new read replaces it
// (replace-passages.ts); without a hash the new read is always a full one.
async function handleRetryFailed(userId: string, courseId: string, only?: string[]): Promise<Response> {
  if (only !== undefined && !Array.isArray(only)) throw new HttpError("Those files aren't available.", 400);
  const { data: rows, error: rowsError } = await service
    .from("polya_sources")
    .select("id")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .in("status", ["failed", "needs_ocr"]);
  if (rowsError) throw new Error(`failed sources lookup failed: ${rowsError.message}`);
  const ids = (rows ?? []).map((row) => row.id as string).filter((id) => !only || only.includes(id));

  if (ids.length > 0) {
    await markImporting(userId, courseId);
    const { error: requeueError } = await service
      .from("polya_sources")
      .update({
        status: "queued",
        attempts: 0,
        error: null,
        claimed_at: null,
        next_attempt_at: null,
        pages_parsed: 0,
        content_sha256: null,
      })
      .in("id", ids)
      .in("status", ["failed", "needs_ocr"]);
    if (requeueError) throw new Error(`re-queue failed: ${requeueError.message}`);
    await kickPump(userId); // process the re-queued items in the background
  }

  const progress = await countProgress(userId, courseId);
  return json({ course_id: courseId, retried: ids.length, progress });
}

// Only the student's own upload: an imported file would come back with the
// next check for updates. The status is checked by the delete itself, so a
// file a retry has just queued stays.
async function handleRemoveSource(userId: string, courseId: string, sourceId: string, read: boolean): Promise<Response> {
  if (!isRecordId(sourceId)) throw new HttpError("That file isn't available.", 400);
  const { data, error } = await service
    .from("polya_sources")
    .delete()
    .eq("id", sourceId)
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .in("status", read ? SETTLED_STATUSES : UNREAD_STATUSES)
    .in("origin", UPLOAD_ORIGINS)
    .select("storage_path");
  if (error) throw new Error(`source removal failed: ${error.message}`);
  if (data.length === 0) throw new HttpError("That file isn't available.", 404);
  const path = data[0]!.storage_path as string | null;
  if (path) await removeUnusedUpload(userId, path);
  return json({ ok: true });
}

const STILL_READING_MESSAGE = "Polya is still reading this file or its new copy. Try again when it's done.";

// The new copy is read as a file of its own and takes the old one's place only
// once that worked (replace-file.ts), so the old one stays open and searchable.
// It is opened here first, to say right away when it can't be read at all.
async function handleReplaceSource(userId: string, body: ReplaceSourceBody, isAnonymous: boolean): Promise<Response> {
  if (!isRecordId(body.source_id)) throw new HttpError("That file isn't available.", 400);
  const upload = await checkedUpload(userId, body, isAnonymous);
  const key = replacementKey(body.source_id.toLowerCase());
  const own = () => service.from("polya_sources").select("id, status, storage_path, title, module_name, folder_path, content_role")
    .eq("user_id", userId).eq("course_id", body.course_id).in("origin", UPLOAD_ORIGINS);
  const [{ data: old, error }, { data: copies, error: copiesError }] = await Promise.all([
    own().eq("id", body.source_id).maybeSingle(),
    own().like("canvas_id", `${key}%`),
  ]);
  if (error || copiesError) throw new Error(`source lookup failed: ${(error ?? copiesError)!.message}`);
  // A retry after a lost reply: this copy is already in place, or on its way.
  if ([old, ...copies!].some((row) => row?.storage_path === upload.storage_path)) return json({ source_id: body.source_id });

  const refuse = async (message: string, status: number): Promise<never> => {
    await removeUnusedUpload(userId, upload.storage_path);
    throw new HttpError(message, status);
  };
  if (!old) return await refuse("That file isn't available.", 404);
  if (![old, ...copies!].every((row) => SETTLED_STATUSES.includes(row.status as string))) return await refuse(STILL_READING_MESSAGE, 409);
  const problem = await uploadProblem(upload.origin, upload.source_kind, await downloadFromStorage(upload.storage_path));
  if (problem) return await refuse(problem, 400);

  // An earlier copy that couldn't be read makes way for this one.
  for (const copy of copies!) {
    const { data: removed, error: removeError } = await service.from("polya_sources")
      .delete().eq("id", copy.id).in("status", UNREAD_STATUSES).select("storage_path");
    if (removeError) throw new Error(`earlier copy removal failed: ${removeError.message}`);
    if (removed[0]?.storage_path) await removeUnusedUpload(userId, removed[0].storage_path as string);
  }
  await markImporting(userId, body.course_id);
  const { error: addError } = await service
    .from("polya_sources")
    .insert({ user_id: userId, course_id: body.course_id, canvas_id: key, ...upload, ...(isKey(old) && { content_role: "solution_key" }) });
  // Another tab's copy got in first.
  if (addError?.code === "23505") return await refuse(STILL_READING_MESSAGE, 409);
  if (addError) throw new Error(`source replacement failed: ${addError.message}`);
  await kickPump(userId);
  return json({ source_id: body.source_id });
}

// Permanently remove a course from the caller's library. Deletes the course row
// — FK `on delete cascade` clears its sources, content units, procedures,
// policies, mastery checks, and conversations — after best-effort removal of the
// stored files (storage isn't covered by the DB cascade).
async function handleDeleteCourse(userId: string, courseId: string): Promise<Response> {
  await assertCourseOwned(userId, courseId);

  const { data: stored } = await service
    .from("polya_sources")
    .select("storage_path")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .not("storage_path", "is", null);
  const paths = (stored ?? [])
    .map((row) => row.storage_path as string | null)
    .filter((path): path is string => !!path);
  if (paths.length > 0) {
    // Best-effort: a failed file delete must not block removing the course.
    await service.storage.from(STORAGE_BUCKET).remove(paths);
  }
  // Same for large PDFs' kept OCR uploads, which live outside the database.
  await releaseCourseOcrFiles(service, userId, courseId);
  // And the photos attached to the course's tutor and coach messages: the
  // messages go with the course, the files would not.
  const photos = await courseChatPhotos(userId, courseId);
  if (photos.length > 0) await service.storage.from(STORAGE_BUCKET).remove(photos);

  const { error } = await service
    .from("polya_courses")
    .delete()
    .eq("id", courseId)
    .eq("user_id", userId);
  if (error) {
    console.error("[polya-import] delete_course failed:", error);
    throw new HttpError("Couldn't remove that course. Try again.", 500);
  }

  return json({ ok: true, course_id: courseId });
}

// Paths of the photos on the student's messages in one course's conversations.
async function courseChatPhotos(userId: string, courseId: string): Promise<string[]> {
  const { data: conversations } = await service
    .from("polya_conversations")
    .select("id")
    .eq("user_id", userId)
    .eq("course_id", courseId);
  const ids = (conversations ?? []).map((row) => row.id as string);
  const paths = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data: rows } = await service
      .from("polya_messages")
      .select("meta")
      .eq("user_id", userId)
      .in("conversation_id", ids.slice(i, i + 100))
      .not("meta->images", "is", null);
    for (const row of rows ?? []) {
      for (const path of imagesFromMeta(row.meta)) if (isChatImagePath(userId, path)) paths.add(path);
    }
  }
  return [...paths];
}

// Seed a synthetic course directly from uploaded bytes (no Canvas) — used by the
// fixture seeder and QA. Uploads each file to storage and queues it so the same
// process pump ingests it.
async function handleSeedFixture(userId: string, body: SeedFixtureBody): Promise<Response> {
  await assertStorageRoom(service, userId, STORAGE_BUCKET, null);
  const canvasCourseId = `fixture-${crypto.randomUUID().slice(0, 8)}`;
  const { data: courseRow, error: courseError } = await service
    .from("polya_courses")
    .insert({
      user_id: userId,
      canvas_course_id: canvasCourseId,
      name: body.course_name,
      import_status: "importing",
    })
    .select("id")
    .single();
  if (courseError || !courseRow) {
    return json({ error: "Couldn't create the fixture course.", code: "internal" }, 500);
  }
  const courseId = courseRow.id as string;

  for (const file of body.files) {
    const { data: sourceRow, error: sourceError } = await service
      .from("polya_sources")
      .insert({
        user_id: userId,
        course_id: courseId,
        origin: file.origin,
        source_kind: file.source_kind,
        canvas_id: null,
        title: file.title,
        content_role: file.content_role ?? "material",
        status: "queued",
      })
      .select("id")
      .single();
    if (sourceError || !sourceRow) {
      return json({ error: "Couldn't queue a fixture file.", code: "internal" }, 500);
    }
    const sourceId = sourceRow.id as string;
    const storagePath = `${userId}/${courseId}/${sourceId}/original.${file.ext}`;
    const bytes = Uint8Array.from(atob(file.content_base64), (c) => c.charCodeAt(0));
    await assertStorageRoom(service, userId, STORAGE_BUCKET, storagePath);
    const { error: uploadError } = await service.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, bytes, { contentType: file.content_type, upsert: true });
    if (uploadError) {
      return json({ error: `Fixture upload failed: ${uploadError.message}`, code: "internal" }, 500);
    }
    await service.from("polya_sources").update({ storage_path: storagePath }).eq("id", sourceId);
  }

  const progress = await countProgress(userId, courseId);
  return json({ course_id: courseId, source_count: body.files.length, progress });
}

const EXTENSION_ORIGINS = new Set([
  "canvas_file",
  "canvas_page",
  "canvas_assignment",
  "canvas_syllabus",
]);
const EXTENSION_KINDS = new Set(["pdf", "html"]);
const EXTENSION_MANIFEST_MAX = 500;

function validManifestEntry(entry: ExtensionManifestEntry): boolean {
  return (
    EXTENSION_ORIGINS.has(entry.origin) &&
    EXTENSION_KINDS.has(entry.source_kind) &&
    typeof entry.canvas_id === "string" &&
    entry.canvas_id.length > 0 &&
    typeof entry.title === "string" &&
    typeof entry.content_sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(entry.content_sha256)
  );
}

// Upsert the course and diff the extension's manifest (by content hash — the
// extension hashed the exact bytes it would upload) against what's stored.
// Returns which items actually need uploading.
async function handleExtensionImportStart(
  userId: string,
  body: ExtensionImportStartBody,
): Promise<Response> {
  const canvasCourseId = String(body.canvas?.course_id ?? "").trim();
  const courseName = String(body.canvas?.name ?? "").trim();
  if (!canvasCourseId || !courseName || !Array.isArray(body.manifest)) {
    return json({ error: "Missing course details.", code: "bad_request" }, 400);
  }
  if (body.manifest.length > EXTENSION_MANIFEST_MAX) {
    return json({ error: "That course has too many items to bring in at once.", code: "bad_request" }, 400);
  }
  const manifest = body.manifest.filter(validManifestEntry);

  // Keyed on (user_id, canvas_course_id) so a PAT import and an extension
  // import of the same course converge on ONE course row. connection_id is
  // deliberately omitted: on conflict it keeps any existing PAT connection.
  const { data: courseRow, error: courseError } = await service
    .from("polya_courses")
    .upsert(
      {
        user_id: userId,
        canvas_course_id: canvasCourseId,
        name: courseName,
        code: body.canvas.code ?? null,
        term_name: body.canvas.term_name ?? null,
        import_status: "importing",
      },
      { onConflict: "user_id,canvas_course_id" },
    )
    .select("id")
    .single();
  if (courseError || !courseRow) {
    console.error("[polya-import] extension course upsert failed:", courseError?.message);
    return json({ error: "Couldn't start the import.", code: "internal" }, 500);
  }
  const courseId = courseRow.id as string;

  const { data: existingRows, error: existingError } = await service
    .from("polya_sources")
    .select("origin, canvas_id, content_sha256, status")
    .eq("user_id", userId)
    .eq("course_id", courseId);
  if (existingError) throw new Error(`existing sources lookup failed: ${existingError.message}`);
  const byKey = new Map(
    ((existingRows ?? []) as Array<{
      origin: string;
      canvas_id: string | null;
      content_sha256: string | null;
      status: string;
    }>)
      .filter((row) => row.canvas_id !== null)
      .map((row) => [`${row.origin}:${row.canvas_id}`, row]),
  );

  const needed: Array<{ origin: string; canvas_id: string; reason: "new" | "changed" }> = [];
  let unchanged = 0;
  for (const entry of manifest) {
    const current = byKey.get(`${entry.origin}:${entry.canvas_id}`);
    if (!current) {
      needed.push({ origin: entry.origin, canvas_id: entry.canvas_id, reason: "new" });
    } else if (
      current.content_sha256 !== entry.content_sha256 ||
      current.status === "failed" ||
      current.status === "needs_ocr"
    ) {
      needed.push({ origin: entry.origin, canvas_id: entry.canvas_id, reason: "changed" });
    } else {
      unchanged++;
    }
  }

  return json({ course_id: courseId, needed, unchanged });
}

// Register one uploaded item as a queued source for the pump. New rows ingest
// from storage like fixtures/uploads; existing rows go through the hash-checked
// refresh path so unchanged bytes don't rebuild anything.
async function handleExtensionRegisterSource(
  userId: string,
  body: ExtensionRegisterSourceBody,
): Promise<Response> {
  const source = body.source;
  if (!source || !validManifestEntry(source) || typeof source.storage_path !== "string") {
    return json({ error: "That item can't be added.", code: "bad_request" }, 400);
  }
  await assertCourseOwned(userId, body.course_id);
  assertUserStoragePath(userId, source.storage_path);

  const { data: existing } = await service
    .from("polya_sources")
    .select("id, status")
    .eq("user_id", userId)
    .eq("course_id", body.course_id)
    .eq("origin", source.origin)
    .eq("canvas_id", source.canvas_id)
    .maybeSingle();

  const shared = {
    title: source.title,
    module_name: source.module_name ?? null,
    folder_path: source.folder_path ?? null,
    canvas_url: source.canvas_url ?? null,
    size_bytes: source.size_bytes ?? null,
    canvas_updated_at: source.canvas_updated_at ?? null,
    due_at: source.due_at ?? null,
    storage_path: source.storage_path,
    status: "queued" as const,
    attempts: 0,
    error: null,
    claimed_at: null,
    pages_parsed: 0,
  };

  if (existing) {
    const { error } = await service
      .from("polya_sources")
      // Interrupting a PDF partway: its saved hash is of pages not all read yet.
      .update({ ...shared, needs_refresh: true, ...(existing.status === "parsing" ? { content_sha256: null } : {}) })
      .eq("id", existing.id as string);
    if (error) {
      console.error("[polya-import] extension source update failed:", error.message);
      return json({ error: "Couldn't add that item.", code: "internal" }, 500);
    }
    await kickPump(userId); // process the (re)registered item in the background
    return json({ source_id: existing.id });
  }

  const { data, error } = await service
    .from("polya_sources")
    .insert({
      user_id: userId,
      course_id: body.course_id,
      origin: source.origin,
      source_kind: source.source_kind,
      canvas_id: source.canvas_id,
      content_role:
        source.content_role ??
        classifyContentRole({
          origin: source.origin,
          title: source.title,
          folderPath: source.folder_path ?? undefined,
          moduleName: source.module_name ?? undefined,
        }),
      ...shared,
    })
    .select("id")
    .single();
  if (error || !data) {
    console.error("[polya-import] extension source insert failed:", error?.message);
    return json({ error: "Couldn't add that item.", code: "internal" }, 500);
  }
  await kickPump(userId); // process the registered item in the background
  return json({ source_id: data.id });
}

function httpErrorCode(status: number): string {
  if (status === 404) return "not_found";
  if (status === 403) return "forbidden";
  if (status === 400) return "bad_request";
  if (status === 409) return "conflict";
  if (status === 413) return "too_large";
  if (status >= 500) return "internal";
  return "unauthorized";
}

// Enumerator failure → log and treat as empty (non-fatal; another source path
// may still work).
function warnEmpty(label: string, error: unknown): never[] {
  console.warn(`[polya-import] ${label} failed:`, error instanceof Error ? error.message : error);
  return [];
}

interface MediaSourceEntry extends KalturaMediaEntry {
  canvasUrl: string;
}

// Discover the course's Kaltura media gallery and list its lecture videos.
// Returns each entry with a Canvas deep-link (the gallery tool tab) for the
// "Open in Canvas" affordance. Transcript availability is resolved later, at
// fetch time — enumeration stays cheap (one LTI dance per course).
async function enumerateMediaEntries(
  client: CanvasClient,
  courseId: string,
): Promise<MediaSourceEntry[]> {
  const media = await openCourseMediaSession(client, courseId);
  if (!media) return []; // course has no Kaltura tool
  const galleryUrl = `${client.baseUrl}/courses/${courseId}/external_tools/${media.tool.id}`;
  const entries = await listCourseMediaEntries(media.session);
  return entries.map((entry) => ({ ...entry, canvasUrl: galleryUrl }));
}

// Resolve module File ids → file metadata, bounded (cap + limited concurrency) so
// enumeration stays fast. Inaccessible files are dropped.
async function resolveModuleFiles(
  client: CanvasClient,
  courseId: string,
  fileIds: string[],
): Promise<CanvasFileMeta[]> {
  const capped = fileIds.slice(0, 100);
  const concurrency = 8;
  const out: CanvasFileMeta[] = [];
  for (let i = 0; i < capped.length; i += concurrency) {
    const batch = capped.slice(i, i + concurrency);
    const metas = await Promise.all(
      batch.map((id) => client.getFileMeta(courseId, id).catch(() => null)),
    );
    for (const meta of metas) {
      if (meta) out.push(meta);
    }
  }
  return out;
}

interface Progress {
  total: number;
  queued: number;
  fetching: number;
  parsing: number;
  embedding: number;
  ready: number;
  failed: number;
  skipped: number;
  needs_ocr: number;
  /** Unfinished files held back for a while; also counted under their own status. */
  waiting: number;
}

async function countProgress(userId: string, courseId: string): Promise<Progress> {
  const { data } = await service
    .from("polya_sources")
    .select("status, next_attempt_at")
    .eq("user_id", userId)
    .eq("course_id", courseId);

  const now = Date.now();
  const progress: Progress = {
    total: 0,
    queued: 0,
    fetching: 0,
    parsing: 0,
    embedding: 0,
    ready: 0,
    failed: 0,
    skipped: 0,
    needs_ocr: 0,
    waiting: 0,
  };
  for (const row of data ?? []) {
    progress.total += 1;
    if (isWaiting(row, now)) progress.waiting += 1;
    const status = row.status as keyof Progress;
    if (status in progress) progress[status] += 1;
  }
  return progress;
}
