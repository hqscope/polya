import { openDatabase } from "@/lib/supabase/lazy";

export type FeedbackCategory = "problem" | "idea" | "other";

// The deployed commit when Vercel provides it, so a report can be matched to a release.
const APP_VERSION = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null;

/** Saves a note for the Polya team to read. False when it didn't go through. */
export async function sendFeedback(category: FeedbackCategory, body: string): Promise<boolean> {
  const { error } = await openDatabase()
    .then((db) => db.from("polya_feedback").insert({ product: "polya", category, body, app_version: APP_VERSION }))
    .catch((error: Error) => ({ error }));
  if (error) console.error("[feedback] not saved:", error.message);
  return !error;
}
