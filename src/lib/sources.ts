import { isDocumentText } from "../../supabase/functions/_shared/upload-checks.ts";
import type { TutorSource } from "./sse.ts";

// Shared presentation mapping for polya_sources.status values.

export function sourceStatusLabel(status: string): string {
  switch (status) {
    case "ready":
      return "Ready";
    case "failed":
      return "Couldn't read";
    case "needs_ocr":
      return "Scanned, not read";
    case "skipped":
      return "Skipped";
    default:
      return "Working…";
  }
}

export function sourceStatusClass(status: string): string {
  switch (status) {
    case "ready":
      return "text-accent-ink";
    case "failed":
      return "text-danger";
    case "needs_ocr":
      return "text-amber";
    default:
      return "text-ink3";
  }
}

// Where a source's "open the original" link goes, in the student's words.
export function sourceOpenLabel(origin: string | null | undefined): string {
  if (origin === "drive_file") return "Open in Google Drive";
  if (origin === "site_page" || origin === "site_file") return "Open on the course website";
  return "Open in Canvas";
}

// Short badge text for a source. Lecture videos read as "video" regardless of
// the underlying transcript format; otherwise "transcript_vtt" → "vtt".
export function sourceKindBadge(kind: string, origin?: string): string {
  if (origin === "canvas_media") return "video";
  if (kind === "image") return "photo";
  if (isDocumentText({ origin, source_kind: kind })) return "document";
  return kind.startsWith("transcript_")
    ? kind.slice("transcript_".length)
    : kind;
}

/** The same, as shown beside a file. */
export function sourceKindLabel(kind: string, origin?: string): string {
  const badge = sourceKindBadge(kind, origin);
  if (badge === "pdf") return "PDF";
  if (badge === "html") return "Web page";
  if (kind.startsWith("transcript_") && badge !== "video" && badge !== "document") return "Transcript";
  return badge.charAt(0).toUpperCase() + badge.slice(1);
}

/** A whole file, for the viewer that opens citations. */
export function fileSource(sourceId: string, title: string): TutorSource {
  return {
    n: 0,
    unit_id: "",
    source_id: sourceId,
    title,
    unit_type: "document",
    page_start: 1,
    page_end: null,
    t_start_ms: null,
    t_end_ms: null,
    snippet: "",
  };
}
