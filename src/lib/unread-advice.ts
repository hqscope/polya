import { DRIVE_COPY } from "../../supabase/functions/_shared/drive-grant.ts";
import { isOwnUpload } from "../../supabase/functions/_shared/file-replacement.ts";
import { STORAGE_FULL_MESSAGE } from "../../supabase/functions/_shared/storage-quota.ts";
import {
  IMAGE_TOO_LARGE_MESSAGE, UPLOAD_NOT_IMAGE_MESSAGE, UPLOAD_NOT_PDF_MESSAGE,
  UPLOAD_TOO_LARGE_MESSAGE, UPLOAD_TOO_MANY_PAGES_MESSAGE,
} from "../../supabase/functions/_shared/upload-checks.ts";
import { WEB_COPY } from "../../supabase/functions/_shared/web-sources.ts";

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
  // Polya has no page to connect Google Drive from yet, so a school-only file has to be downloaded.
  [DRIVE_COPY.needsSchoolAccount]: {
    text: "This file is only open to your school’s Google accounts. Download it from Google Drive, then add it here.", retry: false,
  },
  [DRIVE_COPY.noAccess]: { text: "Your Google account can’t open this file. It may have been removed, or it isn’t shared with you.", retry: true },
  [DRIVE_COPY.blockedBySchool]: { text: `${DRIVE_COPY.blockedBySchool} Download it, then add it here.`, retry: false },
  [DRIVE_COPY.noDownload]: { text: DRIVE_COPY.noDownload, retry: false },
  [DRIVE_COPY.tooLarge]: { text: DRIVE_COPY.tooLarge, retry: false },
  [DRIVE_COPY.unsupported]: { text: DRIVE_COPY.unsupported, retry: false },
  [DRIVE_COPY.unavailable]: { text: DRIVE_COPY.unavailable, retry: true },
  [WEB_COPY.pageGone]: { text: WEB_COPY.pageGone, retry: true },
  [WEB_COPY.fileGone]: { text: WEB_COPY.fileGone, retry: true },
  [WEB_COPY.pageUnreadable]: { text: "Polya couldn’t open this page on the course website. Try again later.", retry: true },
  [WEB_COPY.badLink]: { text: "Polya couldn’t open this file’s link. Try again later.", retry: true },
  [WEB_COPY.notPdf]: { text: "This link didn’t lead to a PDF. If you can open the file, download it and add it here.", retry: false },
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
