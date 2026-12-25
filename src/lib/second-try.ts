import { gradePart } from "../../supabase/functions/_shared/study-grade.ts";
import { responsesFromDrafts, type Draft, type GradedAttempt, type PublicPart } from "./study.ts";

/** The missed parts a student can have another go at. Written parts need reading, so they aren't among them. */
export function secondTryParts(
  parts: readonly PublicPart[],
  { results, answers }: Pick<GradedAttempt, "results" | "answers">,
): number[] {
  return parts.flatMap((part, i) => {
    const result = results[i];
    return part.kind !== "free_response" && answers[i]?.kind === part.kind && result?.ok && !result.correct ? [i] : [];
  });
}

export type SecondTry = { ok: false; message: string } | { ok: true; open: number[] };

/** Checks the parts still open. Nothing is recorded: the first try is the one that counts. */
export function checkAgain(
  parts: readonly PublicPart[],
  answers: GradedAttempt["answers"],
  drafts: readonly Draft[],
  open: readonly number[],
  stem = "",
): SecondTry {
  const responses = responsesFromDrafts(parts, drafts);
  const missed: number[] = [];
  for (const i of open) {
    const result = gradePart(answers[i]!, responses[i]!, { question: { stem, prompt: parts[i]!.prompt } });
    if (!result.ok) return { ok: false, message: result.message };
    if (!result.correct) missed.push(i);
  }
  return { ok: true, open: missed };
}
