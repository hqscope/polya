// The import pump's single bounded step: claim one source, advance it one
// stage (fetch -> parse a page batch -> chunk+embed -> ready), persist cursors,
// return whether more work remains. Sources with a pre-set storage_path
// (fixtures, uploaded transcripts) skip the Canvas fetch; course-website
// sources (web-sources.ts) fetch from the open web instead of Canvas.
import { service } from "./service.ts";
import { CONNECTIONS_TABLE } from "./connections.ts";
import { transientBackoffMs, type TransientHint } from "./backoff.ts";
import { trackServer } from "./events.ts";
import {
  CanvasAuthError,
  CanvasClient,
  extractCanvasFileIds,
  extractKalturaEntryIds,
  normalizeRichText,
  stripHtmlToText,
} from "./canvas.ts";
import { classifyContentRole } from "./content-roles.ts";
import {
  chunksFromPages,
  chunksFromText,
  downloadFromStorage,
  embedAndInsertChunks,
  sha256Hex,
  storageKeyFor,
  uploadToStorage,
  type SourceRow,
} from "./ingest.ts";
import { extractPageRange, getPdfInfo } from "./pdf.ts";
import type { PageText } from "./chunker.ts";
import { ocrEnabled, ocrImage, ocrProvider, readPdfPages } from "./ocr.ts";
import { addFigures, LARGE_PDF_BYTES } from "./ocr-pages.ts";
import { ocrFileStore, releaseOcrFiles } from "./ocr-uploads.ts";
import { GeminiTransientError } from "./embeddings.ts";
import { chargeImportUnits } from "./import-caps.ts";
import { STORAGE_FULL_MESSAGE, StorageFullError } from "./storage-quota.ts";
import {
  fetchBestTranscript,
  getMediaEntry,
  openCourseMediaSession,
  type KalturaSession,
} from "./kaltura.ts";
import { parseTranscript } from "./transcripts.ts";
import { documentChunks, parseDocument } from "./document-text.ts";
import { extractProcedures } from "./procedures.ts";
import {
  beginRebuild,
  clearPastCursor,
  finishRebuild,
  holdLease,
  LeaseLostError,
  settle,
  STAGED,
  swapIn,
  updateSource,
} from "./replace-passages.ts";
import { replacedId } from "./file-replacement.ts";
import { takePlace } from "./replace-file.ts";
import { embedAndInsertTranscript, embedAndInsertProcedures } from "./ingest-extra.ts";
import type { DriveReader } from "./drive-grant.ts";
import { newDriveReader } from "./drive-grant-store.ts";
import { fetchSitePageText, fetchWebPdf, WEB_ORIGINS } from "./web-sources.ts";
import {
  IMAGE_TOO_LARGE_MESSAGE,
  isDocumentText,
  looksLikeJpeg,
  looksLikePdf,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_PAGES,
  NO_TEXT_MESSAGE,
  UPLOAD_NOT_IMAGE_MESSAGE,
  UPLOAD_NOT_PDF_MESSAGE,
  UPLOAD_TOO_LARGE_MESSAGE,
  UPLOAD_TOO_MANY_PAGES_MESSAGE,
} from "./upload-checks.ts";

// Small page window so a step that has to OCR every page still fits the edge
// CPU/wall budget (OCR is ~seconds/page); text-only PDFs just take a few more
// cheap steps.
const PARSE_PAGE_BATCH = 10;
const LEASE_MS = 2 * 60 * 1000; // matches polya_claim_import_work's 2-minute lease
const MAX_ATTEMPTS = 8; // transient (quota/rate-limit) retries and lost leases before giving up
const GAVE_UP_MESSAGE = "We couldn't finish reading this after several tries. It may be too large to read.";

// Columns advance() needs off a claimed source. Exported so the background
// pump's batch claim projects the same shape as processOneStep's single claim.
export const SOURCE_COLUMNS =
  "id, user_id, course_id, origin, source_kind, canvas_id, title, folder_path, module_name, canvas_url, storage_path, content_role, page_count, pages_parsed, chunks_embedded, size_bytes, attempts, claimed_at, status, content_sha256, needs_refresh, due_at";

export interface ProcessResult {
  done: boolean;
  source_id?: string;
  status?: string;
  retry_after_ms?: number;
  // True milliseconds until the next source becomes claimable (lease expiry AND
  // retry backoff both elapsed). Unlike retry_after_ms it is NOT capped at the
  // lease window — the background pump uses it to park instead of spinning
  // through self-invocations while every source waits out an hours-long backoff.
  next_work_in_ms?: number;
  // Set when the source failed because Canvas rejected the token — the pump uses
  // it to stop hammering the same broken connection, and the legacy single-step
  // path re-throws it so the client can prompt for a fresh token.
  canvas_auth?: boolean;
}

export interface Connection {
  base_url: string;
  access_token: string;
  // Local-only escape hatch for the mock-Canvas integration test.
  allow_insecure?: boolean;
}

/** A database read failed partway through a step: retry it, never act on the missing answer. */
class ImportLookupError extends Error {
  readonly transient = true;
  constructor(what: string, detail: string) {
    super(`${what} lookup failed: ${detail}`);
    this.name = "ImportLookupError";
  }
}

// Per-pump-invocation state shared across the sources advanced in one run.
// Holds one lecture-video (Kaltura) session per course so entries from the same
// course reuse a single LTI dance; the session KS lives only here, never
// persisted or logged.
export interface AdvanceContext {
  kalturaSessions: Map<string, Promise<KalturaSession | null>>;
  // Reads school-only Google files as the student; access tokens are cached
  // for this invocation only. Created on first use.
  driveReader?: DriveReader;
}

export function newAdvanceContext(): AdvanceContext {
  return { kalturaSessions: new Map() };
}

function driveReaderFor(ctx?: AdvanceContext): () => DriveReader {
  return () => {
    if (!ctx) return newDriveReader();
    ctx.driveReader ??= newDriveReader();
    return ctx.driveReader;
  };
}

// Web fetches hand back exact-length Uint8Arrays; the PDF helpers take ArrayBuffer.
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

// Legacy single-step pump: claim one source and advance it. Kept for the
// `process` action and tests; the background pump claims a batch and runs
// advanceClaimedSource() concurrently instead.
export async function processOneStep(
  userId: string,
  courseId: string,
  connection: Connection | null,
): Promise<ProcessResult> {
  const { data: claimed, error } = await service
    .rpc("polya_claim_import_work", { p_user_id: userId, p_course_id: courseId })
    .select(SOURCE_COLUMNS);

  if (error) throw new Error(`claim failed: ${error.message}`);
  const source = (Array.isArray(claimed) ? claimed[0] : claimed) as SourceRow | undefined;

  // Nothing claimable: finish only if no non-terminal work remains; otherwise
  // sources are leased mid-backoff, so tell the client to wait and re-pump.
  if (!source) return await finishOrWait(userId, courseId);

  const result = await advanceClaimedSource(source, connection);
  // Preserve the legacy contract: surface an auth failure so the client prompts
  // for a fresh token (the pump instead reads result.canvas_auth and moves on).
  if (result.canvas_auth) {
    throw new CanvasAuthError("Your Canvas access token stopped working.");
  }
  return result;
}

// Advance one already-claimed source by a single stage. Shared by processOneStep
// and the background pump. Never throws for an *expected* import failure — it
// records the outcome on the row and returns a terminal / "retrying" status so a
// batch pump can keep draining other sources; only unexpected errors propagate.
export async function advanceClaimedSource(
  source: SourceRow,
  connection: Connection | null,
  ctx?: AdvanceContext,
): Promise<ProcessResult> {
  try {
    return await advanceAndRecord(source, connection, ctx);
  } catch (err) {
    if (!(err instanceof LeaseLostError)) throw err;
    // Whoever has it now records the outcome.
    console.warn(`[polya-import] ${err.message}`);
    return { done: false, source_id: source.id, status: "retrying", retry_after_ms: 400 };
  }
}

async function advanceAndRecord(
  source: SourceRow,
  connection: Connection | null,
  ctx?: AdvanceContext,
): Promise<ProcessResult> {
  // The claim counts a lease that ran out as an attempt (a worker died on
  // this source). One that keeps doing so is given up on, or its course
  // would stay "importing" forever.
  if ((source.attempts ?? 0) >= MAX_ATTEMPTS) {
    console.error(`[polya-import] source ${source.id} gave up after ${source.attempts} attempts`);
    await failSource(source, GAVE_UP_MESSAGE);
    return { done: false, source_id: source.id, status: "failed" };
  }
  try {
    const status = await advance(source, connection, ctx);
    // Release the lease so a still-in-progress source (e.g. a PDF mid-parse) can
    // be re-claimed on the very next pump cycle. The step worked, so earlier
    // failures no longer count: a long scan may hit many rate limits in all.
    await holdLease(source);
    await service.from("polya_sources").update({ claimed_at: null, attempts: 0 }).eq("id", source.id);
    return { done: false, source_id: source.id, status };
  } catch (err) {
    if (err instanceof LeaseLostError) throw err;
    if (err instanceof CanvasAuthError) {
      if (connection) {
        await service
          .from(CONNECTIONS_TABLE)
          .update({ status: "invalid" })
          .eq("user_id", source.user_id)
          .eq("base_url", connection.base_url);
      }
      await failSource(source, "Your Canvas access token stopped working.");
      return { done: false, source_id: source.id, status: "failed", canvas_auth: true };
    }

    // Over the Lectra storage quota (4.3): nothing was stored. Fail the source
    // with the storage-full message; "retry failed" re-queues it once there's room.
    if (err instanceof StorageFullError) {
      await failSource(source, STORAGE_FULL_MESSAGE);
      return { done: false, source_id: source.id, status: "failed" };
    }

    const attempts = (source.attempts ?? 0) + 1;

    // Transient (quota / rate limit / 5xx / network): re-queue with a stretched
    // next_attempt_at backoff so a daily quota can actually reset between
    // attempts; the claim RPCs skip the row until then while other sources
    // proceed. Retry until MAX_ATTEMPTS, then give up with a friendly message.
    if (isTransient(err) && attempts < MAX_ATTEMPTS) {
      const hint = err as TransientHint;
      const backoff = transientBackoffMs(attempts, hint);
      console.warn(
        `[polya-import] transient on ${source.id} (attempt ${attempts}, retry in ${Math.round(backoff / 1000)}s):`,
        errMessage(err),
      );
      await holdLease(source);
      await service
        .from("polya_sources")
        .update({
          attempts,
          last_error_at: new Date().toISOString(),
          next_attempt_at: new Date(Date.now() + backoff).toISOString(),
          claimed_at: null,
        })
        .eq("id", source.id);
      // Provider-wide limits gate the whole queue, not just this row -- see
      // gateSiblingSources for why this is the difference between one storage
      // download per attempt cycle and one per source.
      if (isProviderWide(err)) {
        await gateSiblingSources(source, backoff);
      }
      // Short delay hint so the legacy client immediately claims the next source.
      return { done: false, source_id: source.id, status: "retrying", retry_after_ms: 400 };
    }

    console.error(`[polya-import] source ${source.id} failed:`, err);
    await failSource(
      source,
      isTransient(err)
        ? "We couldn't finish reading this after several tries — it may be a rate limit. Try again later."
        : errMessage(err).slice(0, 400),
      attempts,
    );
    return { done: false, source_id: source.id, status: "failed" };
  }
}

// Called when nothing is claimable. Marks the course complete only when every
// source is terminal; otherwise the remaining sources are leased mid-backoff, so
// wait until the soonest lease expires and let the client re-pump.
export async function finishOrWait(userId: string, courseId: string): Promise<ProcessResult> {
  const { data, error } = await service
    .from("polya_sources")
    .select("status, claimed_at, next_attempt_at")
    .eq("user_id", userId)
    .eq("course_id", courseId);
  // Without the rows there's no telling whether anything is still waiting.
  if (error) throw new ImportLookupError("pending sources", error.message);

  const rows = (data ?? []) as Array<{
    status: string;
    claimed_at: string | null;
    next_attempt_at: string | null;
  }>;
  const pending = rows.filter((row) =>
    ["queued", "fetching", "parsing", "embedding"].includes(row.status),
  );

  if (pending.length === 0) {
    // Only the transition to complete emits the event (not every idle poll).
    const { data: updated, error: updateError } = await service
      .from("polya_courses")
      .update({ import_status: "complete", imported_at: new Date().toISOString() })
      .eq("id", courseId)
      .eq("user_id", userId)
      .neq("import_status", "complete")
      .select("id");
    if (updateError) throw new Error(`course completion failed: ${updateError.message}`);
    if ((updated ?? []).length > 0) {
      const counts: Record<string, number> = {};
      for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
      await trackServer(userId, "import_completed", courseId, counts);
    }
    return { done: true };
  }

  // A row is claimable once BOTH its lease and its retry backoff have elapsed.
  const now = Date.now();
  let soonest = Number.POSITIVE_INFINITY;
  for (const row of pending) {
    const leaseIn = row.claimed_at ? new Date(row.claimed_at).getTime() + LEASE_MS - now : 0;
    const backoffIn = row.next_attempt_at ? new Date(row.next_attempt_at).getTime() - now : 0;
    soonest = Math.min(soonest, Math.max(0, leaseIn, backoffIn));
    if (soonest === 0) break;
  }
  if (!Number.isFinite(soonest)) soonest = 0;
  return {
    done: false,
    // Capped hint for the legacy client's re-pump loop…
    retry_after_ms: Math.min(LEASE_MS, Math.max(1500, soonest + 500)),
    // …and the uncapped truth for the background pump's park decision.
    next_work_in_ms: soonest,
  };
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isTransient(err: unknown): boolean {
  // Duck-typed so other adapters (e.g. the lecture-video fetcher) can mark
  // their own errors retryable without importing Gemini's class.
  if (typeof err === "object" && err !== null && (err as { transient?: boolean }).transient === true) {
    return true;
  }
  const message = errMessage(err).toLowerCase();
  return (
    message.includes("429") ||
    message.includes("quota") ||
    message.includes("rate limit") ||
    message.includes("timeout") ||
    message.includes("temporarily") ||
    message.includes("(500)") ||
    message.includes("(502)") ||
    message.includes("(503)") ||
    message.includes("(504)")
  );
}

// A provider-wide limit (embedding quota, 429, rate limit) is a property of the
// account, not of the source that happened to trip it. Backing off only that
// source lets every sibling get claimed and re-discover the same wall -- and
// because the embed step runs *after* downloadFromStorage, each rediscovery
// costs a full PDF pull from Storage. One stuck import of 100 sources therefore
// burned ~100 downloads per attempt cycle instead of one.
function isProviderWide(err: unknown): boolean {
  if (err instanceof GeminiTransientError) return true;
  if (typeof err === "object" && err !== null && (err as TransientHint).daily === true) {
    return true;
  }
  const message = errMessage(err).toLowerCase();
  return (
    message.includes("429") ||
    message.includes("quota") ||
    message.includes("rate limit")
  );
}

// Push every other pending source for this user out past the same backoff, so
// the pump stops handing out claims that can only fail. Never pulls a source
// *earlier* than it was already gated for.
async function gateSiblingSources(source: SourceRow, backoffMs: number): Promise<void> {
  const until = new Date(Date.now() + backoffMs).toISOString();
  const { error } = await service
    .from("polya_sources")
    .update({ next_attempt_at: until, claimed_at: null })
    .eq("user_id", source.user_id)
    .in("status", ["queued", "fetching", "parsing", "embedding"])
    .neq("id", source.id)
    .or(`next_attempt_at.is.null,next_attempt_at.lt.${until}`);
  if (error) {
    // Best effort: the per-source backoff already applied, so a failure here
    // costs extra downloads but never correctness.
    console.warn(`[polya-import] sibling gate failed for ${source.user_id}:`, error.message);
  }
}

async function advance(
  source: SourceRow,
  connection: Connection | null,
  ctx?: AdvanceContext,
): Promise<string> {
  // Every new passage is written; what's left is putting them in place.
  if (source.status === "embedding") return replacedId(source) ? await takePlace(source) : await swapIn(source);
  // Lecture videos: before their transcript exists in storage, fetch it from
  // the media gallery. Once stored, the row carries a real transcript_* kind
  // and a storage_path, so it falls through to advanceTranscript below.
  if (source.origin === "canvas_media" && (!source.storage_path || source.needs_refresh)) {
    return await advanceMediaFetch(source, connection, ctx);
  }
  if (source.origin === "site_page") return await advanceSitePage(source);
  if (source.source_kind === "pdf") return await advancePdf(source, connection, ctx);
  if (source.source_kind === "image") return await advanceImage(source);
  if (source.source_kind === "html") return await advanceHtml(source, connection);
  if (isDocumentText(source)) return await advanceDocument(source);
  if (source.source_kind.startsWith("transcript_")) return await advanceTranscript(source);
  await failSource(source, `Unsupported source kind: ${source.source_kind}`);
  return "failed";
}

// PDF: queued -> fetch bytes to storage + read page count -> parsing;
// parsing -> extract next page batch, chunk+embed, bump cursor -> ready.
// A queued source with needs_refresh re-fetches its bytes, hash-compares, and
// rebuilds its units only when the content actually changed. The old units (and
// the stored file) stay until the new file has opened as a PDF, and the units
// until every page of it is read (replace-passages.ts).
async function advancePdf(
  source: SourceRow,
  connection: Connection | null,
  ctx?: AdvanceContext,
): Promise<string> {
  if (source.status === "queued") {
    const refreshing = Boolean(source.needs_refresh);
    // Refreshing a remote source must re-fetch it, not reuse the stored copy
    // — the stored copy is exactly what might be stale. Course-website files
    // come from the open web; everything else with a URL comes from Canvas.
    const fromWeb = WEB_ORIGINS.has(source.origin);
    const fetchRemote =
      (fromWeb || connection) && source.canvas_url && (!source.storage_path || refreshing);

    if (fetchRemote) {
      // polya_documents refuses anything over MAX_UPLOAD_BYTES, so a bigger
      // file can never import. Fail it before downloading: holding a 100 MB
      // textbook runs the isolate out of memory before any failure is
      // recorded, the lease expires, and the same file is claimed again ahead
      // of everything queued behind it.
      if ((source.size_bytes ?? 0) > MAX_UPLOAD_BYTES) {
        await failSource(source, UPLOAD_TOO_LARGE_MESSAGE);
        return "failed";
      }
      const bytes = fromWeb
        ? toArrayBuffer(await fetchWebPdf(source, driveReaderFor(ctx)))
        : await new CanvasClient(connection!.base_url, connection!.access_token, {
          allowInsecure: connection!.allow_insecure,
        }).downloadFile(source.canvas_url!);
      // Size unknown until fetched (course-website files) or misreported.
      if (bytes.byteLength > MAX_UPLOAD_BYTES) {
        await failSource(source, UPLOAD_TOO_LARGE_MESSAGE);
        return "failed";
      }
      const sha = await sha256Hex(bytes);
      // Timestamp moved but bytes didn't — keep the existing units.
      if (refreshing && unchangedOutput(source, sha)) return await keepUnchanged(source);
      const info = await openPdf(bytes);
      if (!info) {
        await failSource(source, UPLOAD_NOT_PDF_MESSAGE);
        return "failed";
      }
      await beginRebuild(source);
      const storagePath = source.storage_path ?? storageKeyFor(source, "pdf");
      await uploadToStorage(source.user_id, storagePath, bytes, "application/pdf");
      await updateSource(source, {
        storage_path: storagePath,
        content_sha256: sha,
        size_bytes: bytes.byteLength,
        page_count: info.totalPages,
        status: "parsing",
        pages_parsed: 0,
        needs_refresh: false,
      });
      return "parsing";
    }

    if (!source.storage_path) {
      await failSource(source, "No way to fetch this file.");
      return "failed";
    }
    // Fixture / uploaded / extension-registered PDF: bytes already in storage.
    const bytes = await downloadFromStorage(source.storage_path);
    const studentFile = source.origin === "upload_file";
    // A student's own upload is only as trustworthy as its name: refuse
    // anything that isn't a PDF before the parser sees it.
    if (studentFile && !looksLikePdf(new Uint8Array(bytes))) {
      await failSource(source, UPLOAD_NOT_PDF_MESSAGE);
      return "failed";
    }
    const sha = await sha256Hex(bytes);
    if (refreshing && unchangedOutput(source, sha)) return await keepUnchanged(source);
    const info = await openPdf(bytes);
    if (!info) {
      await failSource(source, UPLOAD_NOT_PDF_MESSAGE);
      return "failed";
    }
    if (studentFile && info.totalPages > MAX_UPLOAD_PAGES) {
      await failSource(source, UPLOAD_TOO_MANY_PAGES_MESSAGE);
      return "failed";
    }
    await beginRebuild(source);
    await updateSource(source, {
      content_sha256: sha,
      size_bytes: bytes.byteLength,
      page_count: info.totalPages,
      status: "parsing",
      pages_parsed: 0,
      needs_refresh: false,
    });
    return "parsing";
  }

  // status === "parsing" — extract this page batch's text layer (unpdf), then
  // OCR any image-only pages in the batch and merge them in before chunking.
  // Both are metered per user per day before the work runs (import-caps.ts);
  // over a cap, the source waits for the daily reset instead of failing.
  const batchPages = Math.max(1, Math.min(PARSE_PAGE_BATCH, (source.page_count ?? 0) - source.pages_parsed));
  await chargeImportUnits(service, source.user_id, "pages", batchPages);
  const bytes = await downloadFromStorage(source.storage_path!);
  const range = await extractPageRange(bytes, source.pages_parsed + 1, PARSE_PAGE_BATCH);

  // Image-only pages are transcribed in full; slide-like pages keep their text
  // and gain a line for each picture on them (a diagram, a graph, a photo of
  // a problem), so what a slide shows can be searched and cited too.
  let pages = range.pages;
  if ((range.emptyPages.length > 0 || range.sparsePages.length > 0) && ocrEnabled()) {
    try {
      const read = await readPdfPages(
        bytes,
        range.emptyPages,
        range.sparsePages,
        source.page_count,
        // Metered once readPdfPages knows which pages it will send. A cap
        // error is transient, so it re-queues the batch below instead of
        // being swallowed as a permanent OCR failure (which would drop pages).
        (count, aiUnits) => chargeImportUnits(service, source.user_id, "ocr", count, new Date(), ocrProvider(), aiUnits),
        // A large file's upload is kept across its batches (ocr-uploads.ts),
        // tied to the hash of the bytes it was made from.
        source.content_sha256 ? ocrFileStore(service, source, source.content_sha256) : undefined,
      );
      pages = mergePages(addFigures(range.pages, read.figures), read.transcribed);
    } catch (err) {
      // Transient OCR failure or a daily cap → let the pump re-queue and retry the whole batch.
      if (isTransient(err)) throw err;
      // Permanent OCR failure → keep the text layer only (fall through).
      console.error(`[polya-import] OCR failed for ${source.id}:`, err);
    }
  }

  await clearPastCursor(source);
  const inserted = await embedAndInsertChunks(source, chunksFromPages(pages), source.chunks_embedded);

  // Extract procedures from this page batch (numbered-method decks).
  const procedureUnits = await embedAndInsertProcedures(
    source,
    extractProcedures(pages),
    source.chunks_embedded + inserted,
  );

  const chunksEmbedded = source.chunks_embedded + inserted + procedureUnits;
  const pagesParsed = range.done ? source.page_count : range.nextPage - 1;

  if (!range.done) {
    await holdLease(source);
    await updateSource(source, { pages_parsed: pagesParsed, chunks_embedded: chunksEmbedded, status: "parsing" });
    return "parsing";
  }

  // Done with every page. If nothing at all was extractable (OCR off, or it
  // produced no text on any page), flag needs_ocr so it's visible rather than
  // silently empty; otherwise ready.
  const status = await finishRebuild(
    source,
    chunksEmbedded,
    { pages_parsed: pagesParsed },
    source.page_count > 0 ? "needs_ocr" : "ready",
  );
  // Every batch is read: drop the large file's kept OCR upload.
  if (bytes.byteLength > LARGE_PDF_BYTES) await releaseOcrFiles(service, [source.id]);
  return status;
}

// Photo (a student's own upload, already a shrunk JPEG): read, transcribe,
// chunk and embed in one step, as a single page so citations open it. Metered
// like one scanned PDF page: a page unit and an OCR unit, charged before the
// work so a daily cap re-queues it instead of failing it.
async function advanceImage(source: SourceRow): Promise<string> {
  if (!source.storage_path) {
    await failSource(source, "No way to fetch this file.");
    return "failed";
  }
  const bytes = await downloadFromStorage(source.storage_path);
  if (!looksLikeJpeg(new Uint8Array(bytes))) {
    await failSource(source, UPLOAD_NOT_IMAGE_MESSAGE);
    return "failed";
  }
  if (bytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
    await failSource(source, IMAGE_TOO_LARGE_MESSAGE);
    return "failed";
  }
  const sha = await sha256Hex(bytes);
  if (source.needs_refresh && unchangedOutput(source, sha)) return await keepUnchanged(source);

  await chargeImportUnits(service, source.user_id, "pages", 1);
  let pages: PageText[] = [];
  if (ocrEnabled()) {
    await chargeImportUnits(service, source.user_id, "ocr", 1, new Date(), ocrProvider());
    // A transient failure throws and the pump re-queues the photo.
    const text = await ocrImage(new Uint8Array(bytes));
    if (text) pages = [{ pageNum: 1, text }];
  }

  // The photo is read: only now do its new passages go in.
  await beginRebuild(source);
  const start = source.chunks_embedded;
  const inserted = await embedAndInsertChunks(source, chunksFromPages(pages), start);
  const procedureUnits = await embedAndInsertProcedures(source, extractProcedures(pages), start + inserted);
  // No readable text: flag it so it's visible rather than silently empty.
  return await finishRebuild(
    source,
    start + inserted + procedureUnits,
    { content_sha256: sha, size_bytes: bytes.byteLength, page_count: 1, pages_parsed: 1, needs_refresh: false },
    "needs_ocr",
  );
}

// Merge text-layer pages with OCR'd pages, ordered by page number.
function mergePages(textPages: PageText[], ocrPages: PageText[]): PageText[] {
  return [...textPages, ...ocrPages].sort((a, b) => a.pageNum - b.pageNum);
}

// HTML (page/assignment/syllabus): single step — get text, discover any files
// linked in the body, chunk, embed, ready.
async function advanceHtml(source: SourceRow, connection: Connection | null): Promise<string> {
  let text: string | null = null;
  let rawHtml: string | null = null;
  // Canvas showed the item and it is blank. Anything else without text (locked,
  // missing, not read) keeps what is saved.
  let emptied = false;

  if (source.storage_path) {
    const bytes = await downloadFromStorage(source.storage_path);
    rawHtml = new TextDecoder().decode(bytes);
    text = stripHtmlToText(rawHtml);
  } else if (connection) {
    const client = new CanvasClient(connection.base_url, connection.access_token, {
      allowInsecure: connection.allow_insecure,
    });
    const courseId = await courseCanvasId(source.course_id);
    if (source.origin === "canvas_page" && source.canvas_id) {
      const raw = await client.getPageRaw(courseId, source.canvas_id);
      text = raw.text;
      rawHtml = raw.html;
      emptied = raw.emptied;
    } else if (source.origin === "canvas_syllabus") {
      const raw = await client.getCourseSyllabusRaw(courseId);
      text = raw.text;
      rawHtml = raw.html;
      emptied = raw.emptied;
    } else if (source.origin === "canvas_assignment" && source.canvas_id) {
      const assignments = await client.listAssignments(courseId);
      const match = assignments.find((a) => a.assignmentId === source.canvas_id);
      // It may be in the part of the list that didn't load: try again, unless
      // there are saved passages to keep.
      if (!match && client.listsIncomplete && source.chunks_embedded === 0) throw new ImportLookupError("assignment", "Canvas list was cut short");
      rawHtml = match?.descriptionHtml ?? null;
      text = match ? normalizeRichText(match.descriptionHtml) : null;
      emptied = match?.descriptionEmptied ?? false;
    }

    // Pull in PDFs and lecture videos linked inside a page/assignment/syllabus
    // body — the main recovery path when the flat Files index is hidden and the
    // way videos embedded outside the gallery still get transcribed.
    if (rawHtml) {
      await discoverEmbeddedFiles(source, client, courseId, rawHtml);
      await discoverEmbeddedMedia(source, rawHtml);
    }
  }

  return await finishTextSource(source, text, emptied);
}

// Course-website page (or notebook): fetch its text, then the same
// hash-checked chunk+embed as a Canvas page. Single step. canvas_id is the
// address it's read from; for a notebook canvas_url is its GitHub page.
async function advanceSitePage(source: SourceRow): Promise<string> {
  const url = source.canvas_id?.startsWith("https://") ? source.canvas_id : source.canvas_url;
  const text = url ? await fetchSitePageText(url) : null;
  return await finishTextSource(source, text);
}

// Shared tail of the text-source paths: skip near-empty text, keep units when
// a refresh finds the same text, otherwise (re)build them. A refresh that finds
// the page `emptied` removes the old passages, or they'd still be cited; one
// that merely got no text keeps them.
async function finishTextSource(source: SourceRow, text: string | null, emptied = false): Promise<string> {
  if (!text || text.trim().length < 20) {
    const clear = Boolean(source.needs_refresh) && emptied;
    if (clear) await clearSourceOutput(source);
    else await settle(source);
    const status = !clear && source.chunks_embedded > 0 ? "ready" : "skipped";
    await service
      .from("polya_sources")
      .update({ status, needs_refresh: false, ...(clear ? { chunks_embedded: 0 } : {}) })
      .eq("id", source.id);
    return status;
  }

  // Hash the normalized text (HTML rows previously stored no hash) so a
  // refresh can skip the rebuild when only the timestamp moved.
  const sha = await sha256Hex(new TextEncoder().encode(text).buffer as ArrayBuffer);
  if (source.needs_refresh && unchangedOutput(source, sha)) return await keepUnchanged(source);

  await beginRebuild(source);
  const start = source.chunks_embedded;
  const inserted = await embedAndInsertChunks(source, chunksFromText(text), start);
  return await finishRebuild(source, start + inserted, { content_sha256: sha, needs_refresh: false });
}

// A refresh may keep a source's existing units only when the bytes are
// unchanged AND there are units to keep. A source that failed (or needs OCR)
// before the refresh has none, so unchanged bytes still get a full rebuild;
// otherwise a Canvas re-check would flip it to "ready" with nothing behind it.
function unchangedOutput(source: SourceRow, sha: string): boolean {
  return Boolean(source.content_sha256) && sha === source.content_sha256 &&
    source.chunks_embedded > 0 && source.chunks_embedded < STAGED;
}

async function keepUnchanged(source: SourceRow): Promise<string> {
  await settle(source);
  await updateSource(source, { needs_refresh: false, status: "ready" });
  return "ready";
}

/** Why a stored upload can't take the place of a file that was read, or null when it can. */
export async function uploadProblem(origin: string, sourceKind: string, bytes: ArrayBuffer): Promise<string | null> {
  if (sourceKind === "pdf") {
    const info = looksLikePdf(new Uint8Array(bytes)) ? await openPdf(bytes) : null;
    if (!info) return UPLOAD_NOT_PDF_MESSAGE;
    return info.totalPages > MAX_UPLOAD_PAGES ? UPLOAD_TOO_MANY_PAGES_MESSAGE : null;
  }
  if (sourceKind === "image") return looksLikeJpeg(new Uint8Array(bytes)) ? null : UPLOAD_NOT_IMAGE_MESSAGE;
  const text = new TextDecoder().decode(bytes);
  const words = isDocumentText({ origin, source_kind: sourceKind })
    ? parseDocument(text)
    : parseTranscript(text, sourceKind).length;
  return words ? null : NO_TEXT_MESSAGE;
}

// Null when the bytes don't open as a PDF with pages: damaged, cut short, or a
// sign-in page that answered in the file's place.
async function openPdf(bytes: ArrayBuffer): Promise<{ totalPages: number } | null> {
  try {
    const info = await getPdfInfo(bytes);
    return info.totalPages > 0 ? info : null;
  } catch (err) {
    console.warn("[polya-import] PDF didn't open:", errMessage(err));
    return null;
  }
}

// Remove everything saved from a page that is now blank. Units first (they can
// reference procedures), then procedures (steps cascade).
async function clearSourceOutput(source: SourceRow): Promise<void> {
  await holdLease(source);
  await service.from("polya_content_units").delete().eq("source_id", source.id);
  await service.from("polya_procedures").delete().eq("source_id", source.id);
}

const EMBEDDED_FILE_RETRIES = 3;

// Scan a page/assignment HTML body for Canvas file links and queue any PDFs as
// new sources (deduped by canvas identity). Bounded so a link-heavy page can't
// balloon a single step.
async function discoverEmbeddedFiles(
  source: SourceRow,
  client: CanvasClient,
  courseId: string,
  rawHtml: string,
): Promise<void> {
  const fileIds = extractCanvasFileIds(rawHtml).slice(0, 25);
  if (fileIds.length === 0) return;

  const rows: Array<Record<string, unknown>> = [];
  for (const fileId of fileIds) {
    const meta = await client.getFileMeta(courseId, fileId).catch((err) => {
      // Canvas is having trouble: retry the page a few times, then bring it in
      // without this file rather than lose both.
      if (isTransient(err) && (source.attempts ?? 0) < EMBEDDED_FILE_RETRIES) throw err;
      console.warn(`[polya-import] skipped a file linked from ${source.id}:`, errMessage(err));
      return null;
    });
    if (!meta || !meta.isPdf) continue;
    rows.push({
      user_id: source.user_id,
      course_id: source.course_id,
      origin: "canvas_file",
      source_kind: "pdf",
      canvas_id: meta.fileId,
      title: meta.title,
      module_name: source.module_name ?? null,
      folder_path: null,
      canvas_url: meta.downloadUrl,
      content_role: classifyContentRole({ origin: "canvas_file", title: meta.title }),
      size_bytes: meta.sizeBytes,
      status: "queued",
    });
  }
  if (rows.length === 0) return;

  const { error } = await service
    .from("polya_sources")
    .upsert(rows, { onConflict: "user_id,course_id,origin,canvas_id", ignoreDuplicates: true });
  if (error) {
    console.error(`[polya-import] embedded-file queue failed for ${source.id}:`, error.message);
  }
}

const TRANSCRIPT_EXT: Record<string, string> = {
  transcript_srt: "srt",
  transcript_vtt: "vtt",
  transcript_json: "json",
  transcript_txt: "txt",
};

// Lecture video (Kaltura): open (or reuse) the course's media session, download
// the best available transcript for this entry, and store it. Leaves the row
// queued with a real transcript_* kind + storage_path so the next pump step
// parses and embeds it via advanceTranscript. Entries with no transcript yet
// are skipped (not failed) so the course can still complete.
async function advanceMediaFetch(
  source: SourceRow,
  connection: Connection | null,
  ctx?: AdvanceContext,
): Promise<string> {
  if (!connection) {
    await failSource(source, "We couldn't reach this lecture video.");
    return "failed";
  }
  if (!source.canvas_id) {
    await failSource(source, "This lecture video is missing its reference.");
    return "failed";
  }

  const canvasCourseId = await courseCanvasId(source.course_id);
  const session = await getMediaSession(source.course_id, canvasCourseId, connection, ctx);
  if (!session) {
    // Tool vanished or the session couldn't be opened for a non-transient
    // reason — surface it plainly (never leak Kaltura/LTI/KS terms).
    await failSource(source, "We couldn't open this course's lecture videos.");
    return "failed";
  }

  // Videos discovered embedded on a page carry a placeholder title — resolve
  // the real one now that we have a session (gallery entries already have it).
  let titlePatch: { title: string } | null = null;
  if (!source.title || source.title === "Lecture video") {
    const entry = await getMediaEntry(session, source.canvas_id);
    if (entry && entry.title && entry.title !== source.canvas_id) titlePatch = { title: entry.title };
  }

  const transcript = await fetchBestTranscript(session, source.canvas_id);
  if (!transcript) {
    await service
      .from("polya_sources")
      .update({ status: "skipped", needs_refresh: false, ...(titlePatch ?? {}) })
      .eq("id", source.id);
    return "skipped";
  }

  const sha = await sha256Hex(transcript.bytes);
  if (source.needs_refresh && unchangedOutput(source, sha)) return await keepUnchanged(source);
  // Marks saved passages as the old version; advanceTranscript replaces them.
  await beginRebuild(source);

  const ext = TRANSCRIPT_EXT[transcript.kind] ?? "txt";
  const storagePath = source.storage_path ?? storageKeyFor(source, ext);
  await uploadToStorage(source.user_id, storagePath, transcript.bytes, "text/plain; charset=utf-8");
  await service
    .from("polya_sources")
    .update({
      storage_path: storagePath,
      source_kind: transcript.kind,
      content_sha256: sha,
      size_bytes: transcript.bytes.byteLength,
      needs_refresh: false,
      status: "queued", // re-claimed next cycle → advanceTranscript
      ...(titlePatch ?? {}),
    })
    .eq("id", source.id);
  return "queued";
}

// One Kaltura session per course per pump invocation (the LTI dance is the
// costly part). The KS lives only in the context map — never persisted/logged.
async function getMediaSession(
  polyaCourseId: string,
  canvasCourseId: string,
  connection: Connection,
  ctx?: AdvanceContext,
): Promise<KalturaSession | null> {
  const open = (): Promise<KalturaSession | null> => {
    const client = new CanvasClient(connection.base_url, connection.access_token, {
      allowInsecure: connection.allow_insecure,
    });
    return openCourseMediaSession(client, canvasCourseId).then((m) => m?.session ?? null);
  };

  if (!ctx) return await open();
  let cached = ctx.kalturaSessions.get(polyaCourseId);
  if (!cached) {
    cached = open();
    ctx.kalturaSessions.set(polyaCourseId, cached);
  }
  return await cached;
}

// Scan a page/assignment/syllabus body for embedded lecture videos (Kaltura)
// and queue them as canvas_media sources so videos placed outside the gallery
// still get transcribed. Titles are resolved later, at fetch time. Bounded.
async function discoverEmbeddedMedia(source: SourceRow, rawHtml: string): Promise<void> {
  const entryIds = extractKalturaEntryIds(rawHtml).slice(0, 25);
  if (entryIds.length === 0) return;

  const rows = entryIds.map((entryId) => ({
    user_id: source.user_id,
    course_id: source.course_id,
    origin: "canvas_media",
    source_kind: "transcript_txt", // provisional; fetch sets the real format
    canvas_id: entryId,
    title: "Lecture video",
    module_name: "Lecture videos",
    folder_path: null,
    canvas_url: source.canvas_url, // deep-link to the page it was embedded on
    content_role: "material",
    status: "queued",
  }));

  const { error } = await service
    .from("polya_sources")
    .upsert(rows, { onConflict: "user_id,course_id,origin,canvas_id", ignoreDuplicates: true });
  if (error) {
    console.error(`[polya-import] embedded-media queue failed for ${source.id}:`, error.message);
  }
}

// Transcript (from storage): parse into timed segments, embed, ready.
async function advanceTranscript(source: SourceRow): Promise<string> {
  if (!source.storage_path) {
    await failSource(source, "Transcript file missing.");
    return "failed";
  }
  const bytes = await downloadFromStorage(source.storage_path);
  const raw = new TextDecoder().decode(bytes);
  const segments = parseTranscript(raw, source.source_kind);

  if (segments.length === 0) {
    await failSource(source, "Couldn't read any text from that transcript.");
    return "failed";
  }

  const sha = await sha256Hex(bytes);
  await beginRebuild(source);
  const start = source.chunks_embedded;
  const inserted = await embedAndInsertTranscript(source, segments, start);
  return await finishRebuild(source, start + inserted, { content_sha256: sha, needs_refresh: false });
}

const DOCUMENT_INSERT_BATCH = 96;

// Word or PowerPoint: the browser already took the words out. Passages are
// saved in batches, since one insert of a whole book's vectors is too large.
async function advanceDocument(source: SourceRow): Promise<string> {
  const bytes = source.storage_path ? await downloadFromStorage(source.storage_path) : new ArrayBuffer(0);
  const sections = parseDocument(new TextDecoder().decode(bytes));
  if (!sections) {
    await failSource(source, NO_TEXT_MESSAGE);
    return "failed";
  }
  const chunks = documentChunks(source.title, sections);
  await beginRebuild(source);
  const start = source.chunks_embedded;
  let inserted = 0;
  while (inserted < chunks.length) {
    const batch = chunks.slice(inserted, inserted + DOCUMENT_INSERT_BATCH);
    inserted += await embedAndInsertChunks(source, batch, start + inserted);
    await holdLease(source);
  }
  return await finishRebuild(source, start + inserted, { content_sha256: await sha256Hex(bytes), needs_refresh: false });
}

async function courseCanvasId(polyaCourseId: string): Promise<string> {
  const { data, error } = await service
    .from("polya_courses")
    .select("canvas_course_id")
    .eq("id", polyaCourseId)
    .single();
  if (error) throw new ImportLookupError("course", error.message);
  return String(data?.canvas_course_id ?? "");
}

// A failed source keeps the passages it had, without a half-read new version.
async function failSource(source: SourceRow, message: string, attempts?: number): Promise<void> {
  await holdLease(source);
  // A half-read PDF must not match its own hash later and pass for finished.
  const halfRead = source.status === "parsing";
  if (source.chunks_embedded >= STAGED) {
    try {
      await settle(source);
    } catch (err) {
      if (err instanceof LeaseLostError) throw err;
      // The next read settles it (beginRebuild).
      console.error(`[polya-import] couldn't settle ${source.id}:`, errMessage(err));
    }
  }
  const update: Record<string, unknown> = {
    status: "failed",
    error: message,
    last_error_at: new Date().toISOString(),
  };
  if (halfRead) update.content_sha256 = null;
  if (attempts != null) update.attempts = attempts;
  await service.from("polya_sources").update(update).eq("id", source.id);
  // A failed large PDF may still hold a kept OCR upload; "retry failed" re-reads from scratch.
  await releaseOcrFiles(service, [source.id]);
}
