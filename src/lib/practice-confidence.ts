export type Confidence = "sure" | "unsure";

// Only checked answers in this set count. A skipped question can have a
// prediction without having a result, and an answer may have no prediction.
export function confidenceSummary(
  items: readonly { id: string }[],
  predictions: ReadonlyMap<string, Confidence>,
  answers: ReadonlyMap<string, { graded: { all_correct: boolean } }>,
) {
  const counts = { sure: { right: 0, total: 0 }, unsure: { right: 0, total: 0 } };
  const revisit = new Set<string>();
  for (const { id } of items) {
    const prediction = predictions.get(id);
    const answer = answers.get(id);
    if (!prediction || !answer) continue;
    const right = answer.graded.all_correct;
    counts[prediction].total++;
    if (right) counts[prediction].right++;
    if ((prediction === "sure") !== right) revisit.add(id);
  }
  return { ...counts, revisit };
}
