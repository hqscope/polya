import type { NextStep } from "./next-step.ts";

/** What to offer once practice is over. Null when it would only repeat what was just practiced. */
export function stepAfterPractice(step: NextStep | null, practicedTopicId: string | null): NextStep | null {
  if (step?.kind === "topic" && step.topicId === practicedTopicId) return null;
  if (step?.kind === "mixed" && practicedTopicId === null) return null;
  return step;
}

export function missesReturn(missed: number): string | null {
  if (missed === 0) return null;
  return missed === 1 ? "The one you missed comes back in a day." : `The ${missed} you missed come back in a day.`;
}
