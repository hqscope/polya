import { isOwnUpload } from "../../supabase/functions/_shared/file-replacement.ts";
import { STORAGE_FULL_MESSAGE } from "../../supabase/functions/_shared/storage-quota.ts";
import {
  IMAGE_TOO_LARGE_MESSAGE, UPLOAD_NOT_IMAGE_MESSAGE, UPLOAD_NOT_PDF_MESSAGE,
  UPLOAD_TOO_LARGE_MESSAGE, UPLOAD_TOO_MANY_PAGES_MESSAGE,
} from "../../supabase/functions/_shared/upload-checks.ts";

export interface UnreadAdvice {
  text: string;
  /** Reading the same file again could work. */
  retry: boolean;
  removable: boolean;
}

const CHECK_COPY = " Check that it isn’t empty, then add another copy.";

/** What STORAGE_FULL_MESSAGE said until December 2026. Files that failed before then still carry it. */
export const OLD_STORAGE_FULL = "Your Lectra storage is full. Free up space or get more storage in Lectra, then try again.";

/** The reasons process.ts stores that a student can act on. It can also store an internal error, which is never shown. */
export const KNOWN_REASONS: Record<string, Omit<UnreadAdvice, "removable">> = {
  [UPLOAD_TOO_LARGE_MESSAGE]: { text: UPLOAD_TOO_LARGE_MESSAGE, retry: false },
  [UPLOAD_TOO_MANY_PAGES_MESSAGE]: { text: UPLOAD_TOO_MANY_PAGES_MESSAGE, retry: false },
  [UPLOAD_NOT_PDF_MESSAGE]: { text: `${UPLOAD_NOT_PDF_MESSAGE} Save it as a PDF again, then add the new copy.`, retry: false },
  [UPLOAD_NOT_IMAGE_MESSAGE]: { text: `${UPLOAD_NOT_IMAGE_MESSAGE} Take it again, then add the new one.`, retry: false },
  [IMAGE_TOO_LARGE_MESSAGE]: { text: IMAGE_TOO_LARGE_MESSAGE, retry: false },
  "Couldn't read any text from that transcript.": { text: "There were no words to read in this transcript." + CHECK_COPY, retry: false },
  "Couldn't read any text from that file.": { text: "There were no words to read in this file." + CHECK_COPY, retry: false },
  [STORAGE_FULL_MESSAGE]: { text: STORAGE_FULL_MESSAGE, retry: true },
  [OLD_STORAGE_FULL]: { text: STORAGE_FULL_MESSAGE, retry: true },
  "Your Canvas access token stopped working.": { text: "Canvas stopped letting Polya in. Reconnect Canvas, then try again.", retry: true },
  "We couldn't finish reading this after several tries. It may be too large to read.": {
    text: "Polya tried several times and couldn’t finish. Just the chapter or pages you need are more likely to work.", retry: true,
  },
  "We couldn't finish reading this after several tries — it may be a rate limit. Try again later.": {
    text: "Polya was too busy to finish reading this. Try again later.", retry: true,
  },
  "We couldn't reach this lecture video.": { text: "Polya couldn’t open this lecture video. Try again later.", retry: true },
  "We couldn't open this course's lecture videos.": { text: "Polya couldn’t open this lecture video. Try again later.", retry: true },
};

export function unreadAdvice(source: { status: string; error: string | null; origin: string }): UnreadAdvice | null {
  const removable = isOwnUpload(source);
  if (source.status === "needs_ocr") {
    return { text: "Polya couldn’t make out any words in this scan. Try again, or add a clearer copy.", retry: true, removable };
  }
  if (source.status !== "failed") return null;
  const known = Object.hasOwn(KNOWN_REASONS, source.error ?? "") ? KNOWN_REASONS[source.error!] : null;
  return { ...(known ?? { text: "Something went wrong while reading this. Try again, or add another copy.", retry: true }), removable };
}
