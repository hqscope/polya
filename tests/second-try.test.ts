import { test } from "node:test";
import assert from "node:assert/strict";

import { checkAgain, secondTryParts } from "../src/lib/second-try.ts";
import { emptyDraft, type GradedAttempt, type PublicPart } from "../src/lib/study.ts";

const parts: PublicPart[] = [
  { kind: "numeric", prompt: "Find it" },
  { kind: "mc", prompt: "Pick", options: ["a", "b"] },
  { kind: "free_response", prompt: "Why?", points: 4 },
];
const answers: GradedAttempt["answers"] = [
  { kind: "numeric", expr: "1/4", value: 0.25 },
  { kind: "mc", correct: 0 },
  { kind: "free_response", rubric: [], model_answer: "Because", points: 4 },
];
const written = { ok: true as const, correct: false, awarded: 1, points: 4 };
const wrong = { ok: true as const, correct: false };
const right = { ok: true as const, correct: true };

test("only missed parts Polya can check on the spot get another try", () => {
  assert.deepEqual(secondTryParts(parts, { results: [wrong, right, written], answers }), [0]);
  assert.deepEqual(secondTryParts(parts, { results: [right, right, written], answers }), []);
  assert.deepEqual(secondTryParts(parts, { results: [wrong, wrong, written], answers: [] }), []);
});

test("another try says which parts are now right and keeps the rest open", () => {
  const drafts = [{ ...emptyDraft(), numeric: "0.25" }, { ...emptyDraft(), mc: 1 }, emptyDraft()];
  assert.deepEqual(checkAgain(parts, answers, drafts, [0, 1]), { ok: true, open: [1] });
  assert.deepEqual(checkAgain(parts, answers, [drafts[0]!, { ...emptyDraft(), mc: 0 }, emptyDraft()], [0, 1]), { ok: true, open: [] });
});

test("an answer Polya can't read is explained, not counted as another miss", () => {
  const result = checkAgain(parts, answers, [{ ...emptyDraft(), numeric: "1 +" }, emptyDraft(), emptyDraft()], [0]);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.message.length > 0);
});
