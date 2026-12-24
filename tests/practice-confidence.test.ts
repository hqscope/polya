import assert from "node:assert/strict";
import { test } from "node:test";

import { confidenceSummary, type Confidence } from "../src/lib/practice-confidence.ts";

const items = ["a", "b", "c", "d"].map((id) => ({ id }));
const correct = { graded: { all_correct: true, score: 1 } };
const partial = { graded: { all_correct: false, score: 0.75 } };

test("confident partial answers and unsure successes get a second look in original order", () => {
  const predictions = new Map<string, Confidence>([["c", "unsure"], ["d", "unsure"], ["b", "sure"], ["a", "sure"]]);
  const answers = new Map([["d", partial], ["c", correct], ["b", partial], ["a", correct]]);
  const result = confidenceSummary(items, predictions, answers);
  assert.deepEqual(result.sure, { right: 1, total: 2 });
  assert.deepEqual(result.unsure, { right: 1, total: 2 });
  assert.deepEqual([...result.revisit], ["b", "c"]);
});

test("a skipped prediction does not count until the learner returns and checks the answer", () => {
  const predictions = new Map<string, Confidence>([["a", "sure"]]);
  const answers = new Map([["b", correct]]);
  const before = confidenceSummary(items, predictions, answers);
  assert.equal(before.sure.total + before.unsure.total, 0);
  assert.equal(before.revisit.size, 0);
  predictions.set("a", "unsure");
  answers.set("a", correct);
  const after = confidenceSummary(items, predictions, answers);
  assert.deepEqual(after.unsure, { right: 1, total: 1 });
  assert.deepEqual([...after.revisit], ["a"]);
  assert.equal(before.revisit.size, 0);
});

test("ignores out-of-set questions and cleared marks, including across consecutive sets", () => {
  const predictions = new Map<string, Confidence>([["a", "sure"], ["b", "unsure"], ["other", "sure"]]);
  const answers = new Map([["a", correct], ["b", correct], ["other", partial]]);
  predictions.delete("b");
  const current = confidenceSummary(items, predictions, answers);
  assert.deepEqual(current.sure, { right: 1, total: 1 });
  assert.equal(current.unsure.total, 0);
  assert.equal(current.revisit.size, 0);
  const fresh = confidenceSummary(items, new Map(), answers);
  assert.equal(fresh.sure.total + fresh.unsure.total, 0);
  assert.equal(fresh.revisit.size, 0);
});
