// Google Drive / Slides / Docs files linked from a course website, fetched as
// PDF bytes for the import pump through the public export ("anyone with the
// link"), no account needed. Files shared only inside a school's Google domain
// are read with the student's own account instead: see drive-grant.ts.
// Pure module (no Deno globals; fetch is injected) so Node's test runner
// covers it.
import { isDriveId, MAX_GOOGLE_FILE_BYTES } from "./drive.ts";
import {
  FILE_TIMEOUT_MS,
  fetchPublic,
  type FetchLike,
  looksLikePdf,
} from "./safe-fetch.ts";

export type GoogleFileKind = "file" | "slides" | "doc";

export interface GoogleFileRef {
  kind: GoogleFileKind;
  id: string;
}

/** Recognizes a Drive file / Slides / Docs link. Folders, Sheets, Forms and published-to-web links return null. */
export function parseGoogleFileLink(raw: string): GoogleFileRef | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  let kind: GoogleFileKind | null = null;
  let id: string | null = null;

  if (host === "drive.google.com") {
    const byPath = path.match(/^\/file\/(?:u\/\d+\/)?d\/([^/]+)/);
    if (byPath) {
      kind = "file";
      id = byPath[1]!;
    } else if (path === "/open" || path === "/uc") {
      kind = "file";
      id = url.searchParams.get("id");
    }
  } else if (host === "docs.google.com") {
    const match = path.match(/^\/(presentation|document)\/(?:u\/\d+\/)?d\/([^/]+)/);
    // "/d/e/2PACX…" is a published-to-web copy with a different id space.
    if (match && match[2] !== "e") {
      kind = match[1] === "presentation" ? "slides" : "doc";
      id = match[2]!;
    }
  }
  return kind && isDriveId(id) ? { kind, id } : null;
}

/** Stable per-file key for polya_sources.canvas_id, e.g. "slides:1RdQ…". */
export function googleSourceKey(ref: GoogleFileRef): string {
  return `${ref.kind}:${ref.id}`;
}

export function parseGoogleSourceKey(key: string | null | undefined): GoogleFileRef | null {
  const match = String(key ?? "").match(/^(file|slides|doc):(.+)$/);
  if (!match || !isDriveId(match[2])) return null;
  return { kind: match[1] as GoogleFileKind, id: match[2]! };
}

/** Where "Open original" sends the student. */
export function googleViewUrl(ref: GoogleFileRef): string {
  const id = encodeURIComponent(ref.id);
  if (ref.kind === "slides") return `https://docs.google.com/presentation/d/${id}/edit`;
  if (ref.kind === "doc") return `https://docs.google.com/document/d/${id}/edit`;
  return `https://drive.google.com/file/d/${id}/view`;
}

/** The no-account download/export address for a file shared with anyone who has the link. */
export function publicExportUrl(ref: GoogleFileRef): string {
  const id = encodeURIComponent(ref.id);
  if (ref.kind === "slides") return `https://docs.google.com/presentation/d/${id}/export/pdf`;
  if (ref.kind === "doc") return `https://docs.google.com/document/d/${id}/export?format=pdf`;
  // confirm=t skips the "can't scan this file for viruses" page on large files.
  return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
}

function isGoogleContentHost(host: string): boolean {
  return host === "drive.google.com" || host === "docs.google.com" ||
    host === "drive.usercontent.google.com" || host.endsWith(".googleusercontent.com");
}

/**
 * The file as PDF bytes via the public export, or null when Google wants a
 * sign-in (it redirects to accounts.google.com or serves an HTML page).
 */
export async function fetchPublicGooglePdf(
  fetchFn: FetchLike,
  ref: GoogleFileRef,
  maxBytes = MAX_GOOGLE_FILE_BYTES,
): Promise<Uint8Array | null> {
  const response = await fetchPublic(fetchFn, publicExportUrl(ref), {
    maxBytes,
    accept: "application/pdf,*/*",
    allowRedirectHost: isGoogleContentHost,
    timeoutMs: FILE_TIMEOUT_MS,
  });
  if (response.status !== 200) return null;
  return looksLikePdf(response.bytes) ? response.bytes : null;
}
