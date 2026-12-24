import assert from "node:assert/strict";
import { test } from "node:test";

import { buildReviewSheet, hasReviewNote } from "../src/lib/review-sheet.ts";

test("untouched or cleared notes have no downloadable content", () => {
  assert.equal(hasReviewNote(undefined), false);
  assert.deepEqual(buildReviewSheet([]), { count: 0, text: "" });
  assert.deepEqual(buildReviewSheet([undefined, { prompt: "  \n", correction: "\t " }]), { count: 0, text: "" });
});

test("prompts precede corrections, with matching numbers even for half-written notes", () => {
  const { count, text } = buildReviewSheet([
    { prompt: "   ", correction: "" },
    { prompt: " Which sign? ", correction: "" },
    undefined,
    { prompt: "", correction: " Check the units. " },
    { prompt: "What changed?", correction: "Compare the slopes." },
  ]);
  assert.equal(count, 3);
  assert.equal(text, [
    "Recall prompts", "", "1. Which sign?", "", "2. ____________________", "", "3. What changed?",
    "", "", "My corrections", "", "1. ____________________", "", "2. Check the units.", "", "3. Compare the slopes.", "",
  ].join("\n"));
});

test("the sheet includes only the two written fields as plain text", () => {
  const note = {
    id: "private-question-id", topic: "Course title", student: "Name", score: 0.5,
    key: "Worked solution", stem: "Original question", response: "Original submission",
    prompt: "Is x < y?\r\nOr x ≈ y?", correction: "Use Δx.\rCheck x > 0.",
  };
  assert.equal(buildReviewSheet([note]).text, "Recall prompts\n\n1. Is x < y?\nOr x ≈ y?\n\n\nMy corrections\n\n1. Use Δx.\nCheck x > 0.\n");
});
