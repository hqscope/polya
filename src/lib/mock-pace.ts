// The runner supplies its server-corrected countdown and completion count.
// A review reserve is a planning preference only. It never starts a timer.
export const REVIEW_MINUTES = [0, 2, 5, 10, 15] as const;
export type ReviewMinutes = (typeof REVIEW_MINUTES)[number];

export function mockPace(leftMs: number, unfinished: number, reviewMinutes: ReviewMinutes): string | null {
  if (!Number.isFinite(leftMs) || leftMs <= 0 || !Number.isSafeInteger(unfinished) || unfinished < 0) return null;
  if (unfinished === 0) return "All answered. Use the time left to review.";

  const workMs = leftMs - reviewMinutes * 60_000;
  if (workMs <= 0) return `In your review time · ${unfinished} unfinished`;

  // A quiet estimate, rounded down to avoid budgeting past the deadline.
  const seconds = Math.floor(workMs / unfinished / 15_000) * 15;
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  const parts = [min ? `${min} min` : "", sec ? `${sec} sec` : ""].filter(Boolean);
  const duration = parts.length ? parts.join(" ") : "Under 15 sec";
  return unfinished === 1 ? `${duration} for one question` : `${duration} each · ${unfinished} questions left`;
}
