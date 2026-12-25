import { gradePart, type PartKey, type PartResult } from "../../supabase/functions/_shared/study-grade.ts";
import type { Confidence } from "./practice-confidence.ts";
import { partsReady, responsesFromDrafts, type Draft, type GradedAttempt, type PublicPart } from "./study.ts";

function keysMatch(parts: readonly PublicPart[], keys: readonly PartKey[]) {
  return parts.length > 0 && keys.length === parts.length && parts.every((part, i) => part.kind === keys[i]?.kind);
}

// Only revisit questions already checked in this open set. This round never
// records an attempt or moves a question out of tomorrow's review queue.
export function retryIds(
  items: readonly { id: string; parts: readonly PublicPart[] }[],
  predictions: ReadonlyMap<string, Confidence>,
  answers: ReadonlyMap<string, { graded: Pick<GradedAttempt, "all_correct" | "answers"> }>,
  reported: ReadonlySet<string>,
): string[] {
  const ids = new Set<string>();
  for (const { id, parts } of items) {
    const result = answers.get(id)?.graded;
    if (!result || reported.has(id)) continue;
    if (result.all_correct && predictions.get(id) !== "unsure") continue;
    if (!keysMatch(parts, result.answers)) continue;
    ids.add(id);
  }
  return [...ids];
}

export type RetryCheck =
  | { ok: false; message: string }
  | { ok: true; results: (PartResult | null)[]; right: number; checked: number };

/** Check choices and expressions like the first attempt. Written parts are
 * for self-comparison only, so no grade or prior feedback is attached. */
export function checkRetry(
  parts: readonly PublicPart[],
  keys: readonly PartKey[],
  drafts: readonly Draft[],
  stem = "",
): RetryCheck {
  if (!keysMatch(parts, keys)) {
    return { ok: false, message: "This question isn’t available for a self-check." };
  }
  if (drafts.length !== parts.length || !partsReady(parts, drafts)) {
    return { ok: false, message: "Answer every part first." };
  }
  const responses = responsesFromDrafts(parts, drafts);
  const results: (PartResult | null)[] = [];
  let checked = 0;
  let right = 0;
  for (const [i, response] of responses.entries()) {
    const key = keys[i]!;
    if (key.kind === "free_response") {
      results.push(null);
      continue;
    }
    const result = gradePart(key, response, { question: { stem, prompt: parts[i]!.prompt } });
    if (!result.ok) return { ok: false, message: result.message };
    results.push(result);
    checked++;
    if (result.correct) right++;
  }
  return { ok: true, results, right, checked };
}
