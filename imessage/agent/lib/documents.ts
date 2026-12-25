// Sending a student their own course document (or one page of it) as an iMessage attachment.
//
// The send_document tool finds the PDF (filtered by the student's user_id) and returns a short-lived
// signed link in its output. The Photon channel's `action.result` handler (channels/photon.ts) sees
// that output, downloads the PDF, cuts out the requested page, and posts it to the thread as a file.
// Tools can't post to the thread themselves; channel event handlers can.
import type { SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";

import { keyIsClosed, type KeySignals } from "./material-access.ts";
import { normalizeMode, studyRulesFor, type PolicyMode } from "./study-rules.ts";

export const SEND_DOCUMENT_TOOL = "send_document";
const DOCUMENTS_BUCKET = "polya_documents";
/** Long enough for the channel to download it right after the tool returns. */
const SEND_LINK_SECONDS = 10 * 60;
/** iMessage handles large files, but a whole-term PDF isn't a useful text. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export interface DocumentMatch {
  id: string;
  title: string;
  storage_path: string;
  page_count: number | null;
  course_id: string;
}

export interface StudentPdf extends DocumentMatch, KeySignals {
  title: string;
  mode: PolicyMode;
}

export interface SendDocumentOutput {
  status: "sending";
  title: string;
  page: number | null;
  filename: string;
  url: string;
}

export interface SendDocumentMiss {
  status: "not_found" | "no_page" | "withheld";
  message: string;
  candidates?: { title: string; source_id: string }[];
}

/** Words that carry meaning in a document request ("lecture 4 slides" -> ["lecture", "4"]). */
export function queryTerms(query: string): string[] {
  const stop = new Set(["the", "a", "an", "of", "slide", "slides", "page", "pages", "pdf", "my", "for", "on", "in", "deck"]);
  return query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length > 0 && !stop.has(w));
}

/** Scores titles against the request: every term must appear; numbers must match as whole numbers. */
export function scoreTitle(title: string, terms: readonly string[]): number {
  const t = ` ${title.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  let score = 0;
  for (const term of terms) {
    const re = /^\d+$/.test(term) ? new RegExp(`(^|[^0-9])0*${term}([^0-9]|$)`) : new RegExp(term);
    if (!re.test(t)) return 0;
    score += term.length;
  }
  return score;
}

/** A title as compared for an exact match: lowercase words and numbers, no .pdf. */
function plainTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/\.pdf$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * The document the request names, by id or by title, or every match when several fit equally. A
 * title the request names in full wins over longer ones that contain it, so "Midterm 1" can be
 * picked next to "Midterm 1 Solutions".
 */
export function pickDocument(rows: readonly DocumentMatch[], query: string): DocumentMatch | DocumentMatch[] {
  const terms = queryTerms(query);
  const byId = rows.find((r) => r.id === query.trim());
  if (byId) return byId;
  const named = plainTitle(query);
  const exact = named ? rows.filter((r) => plainTitle(r.title) === named) : [];
  if (exact.length === 1) return exact[0]!;
  const meaning = terms.join(" ");
  const sameWords = meaning ? rows.filter((r) => queryTerms(r.title).join(" ") === meaning) : [];
  if (sameWords.length === 1) return sameWords[0]!;
  const scored = rows
    .map((r) => ({ r, s: scoreTitle(r.title, terms) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.r.title.length - b.r.title.length);
  if (scored.length === 0) return [];
  if (scored.length === 1 || scored[0]!.s > scored[1]!.s) return scored[0]!.r;
  return scored.slice(0, 5).map((x) => x.r);
}

/**
 * What to do about a request: the one file to send, or what to tell the student. An answer key in a
 * mode that hides keys is never sent and never offered as one of several matches.
 */
export function chooseDocument(rows: readonly StudentPdf[], query: string, page?: number): StudentPdf | SendDocumentMiss {
  const pick = pickDocument(rows, query);
  const matches = (Array.isArray(pick) ? pick : [pick]) as StudentPdf[];
  const open = matches.filter((row) => !keyIsClosed(row, row.mode));
  if (matches.length > 0 && open.length === 0) {
    const label = studyRulesFor(matches[0]!.mode).label;
    return {
      status: "withheld",
      message: `That file is named or filed like an answer key, and this course is in ${label} mode, so it stays closed here and in the course library. Keys open in Open and Review mode. Say both in one or two lines without urging a switch, then offer the help ${label} mode allows. Don't describe what's in it.`,
    };
  }
  if (matches.length === 0) {
    return { status: "not_found", message: "No PDF in the student's courses matches that. Ask which document they mean, or search first." };
  }
  if (open.length > 1) {
    return {
      status: "not_found",
      message: `Several documents match. Ask which one by title, then call again with its source_id.${open.length < matches.length ? " Another match looks like an answer key, which this course's mode keeps closed: say so if that's the one they want." : ""}`,
      candidates: open.map((d) => ({ title: d.title, source_id: d.id })),
    };
  }
  const found = open[0]!;
  if (page && found.page_count && page > found.page_count) {
    return { status: "no_page", message: `${found.title} has ${found.page_count} pages.` };
  }
  return found;
}

export function attachmentName(title: string, page: number | null): string {
  const base = title.replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "document";
  return page ? `${base}-p${page}.pdf` : `${base}.pdf`;
}

/** The student's PDFs in one course (or all their courses), only rows they own, each with its course's study mode. */
export async function studentPdfs(db: SupabaseClient, studentId: string, courseId?: string): Promise<StudentPdf[]> {
  let q = db
    .from("polya_sources")
    .select("id, title, storage_path, page_count, course_id, module_name, folder_path, content_role, canvas_id")
    .eq("user_id", studentId)
    .eq("source_kind", "pdf")
    .not("storage_path", "is", null)
    .limit(500);
  if (courseId) q = q.eq("course_id", courseId);
  const [{ data, error }, policies] = await Promise.all([
    q,
    db.from("polya_course_policies").select("course_id, mode").eq("user_id", studentId),
  ]);
  // A mode that can't be read stops the send: guessing one could hand over an answer key.
  const failed = error ?? policies.error;
  if (failed) throw new Error(`documents lookup failed (${failed.code || "unknown"})`);
  const modes = new Map((policies.data ?? []).map((row) => [row.course_id as string, row.mode as string]));
  return ((data ?? []) as (Omit<StudentPdf, "mode"> & { canvas_id: string | null })[])
    // A new copy of a file, not in its place yet.
    .filter((row) => !row.canvas_id?.startsWith("replaces:"))
    .map(({ canvas_id: _, ...row }) => ({ ...row, mode: normalizeMode(modes.get(row.course_id)) }));
}

export async function signedDocumentUrl(db: SupabaseClient, path: string): Promise<string> {
  const { data, error } = await db.storage.from(DOCUMENTS_BUCKET).createSignedUrl(path, SEND_LINK_SECONDS);
  if (error || !data?.signedUrl) throw new Error("could not open that document right now");
  return data.signedUrl;
}

/** One page of a PDF as its own PDF (1-based page). Returns null when the page doesn't exist. */
export async function extractPage(bytes: Uint8Array, page: number): Promise<Uint8Array | null> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (page < 1 || page > src.getPageCount()) return null;
  const out = await PDFDocument.create();
  const [copied] = await out.copyPages(src, [page - 1]);
  out.addPage(copied!);
  return out.save();
}

export function isSendOutput(value: unknown): value is SendDocumentOutput {
  const v = value as Partial<SendDocumentOutput> | null;
  return (
    !!v &&
    v.status === "sending" &&
    typeof v.url === "string" &&
    v.url.startsWith("https://") &&
    typeof v.filename === "string" &&
    (v.page === null || typeof v.page === "number")
  );
}
