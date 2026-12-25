// A new copy of one of the student's own files is read as a file of its own,
// so the old one stays whole and open until the new one can take its place
// (replace-file.ts). Until then the copy's canvas_id, which an upload doesn't
// otherwise use, names the file it is for. Pure module: the web app reads it too.
export const UPLOAD_ORIGINS = ["upload_file", "upload_transcript"];
export const UNREAD_STATUSES = ["failed", "needs_ocr"];
export const SETTLED_STATUSES = ["ready", ...UNREAD_STATUSES];

/** Files the student added themselves. An imported one would come back with the next check for updates. */
export function isOwnUpload(source: { origin: string }): boolean {
  return UPLOAD_ORIGINS.includes(source.origin);
}

export function replacementKey(sourceId: string): string {
  return `replaces:${sourceId}`;
}

/** The file this copy is meant to replace, or null when it stands on its own. */
export function replacedId(source: { origin: string; canvas_id?: string | null }): string | null {
  if (!isOwnUpload(source)) return null;
  return source.canvas_id?.match(/^replaces:([0-9a-f-]{36})/i)?.[1] ?? null;
}
