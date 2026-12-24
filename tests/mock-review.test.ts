import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewQuestion } from "../src/lib/mock-exam.ts";
import { hasResult, mockReviewSelection } from "../src/lib/mock-review.ts";

function question(id: string, score: number, topic = "a", secondary: string[] | null = null): ReviewQuestion {
  return {
    id, topic_id: topic, topic_ids: secondary, stem: "Pick one.", sources: [],
    parts: [{ kind: "mc", prompt: "Which is even?", options: ["1", "2"] }],
    attempt: {
      id: "attempt-" + id, question_id: id, responses: [{ kind: "mc", choice: score === 1 ? 1 : 0 }],
      results: [], score, all_correct: score === 1,
    },
    key: { question_id: id, answers: [{ kind: "mc", correct: 1 }], explanation: "Two is even." },
  };
}

const base = {
  questions: [question("x", 0), question("y", 1, "b"), question("z", 0.5, "c", ["a", "a", "b"])],
  filter: "all" as const, topic: null, flags: new Set(["y", "z", "other"]),
  reported: new Set<string>(), retries: new Map<string, boolean>(),
};

test("the report uses each graded topic once, keeps exam numbers and scopes counts", () => {
  const view = mockReviewSelection({ ...base, topic: "b" });
  assert.deepEqual(view.counts, { all: 2, missed: 1, flagged: 2 });
  assert.deepEqual(view.shown.map((row) => row.number), [2, 3]);
  assert.deepEqual(view.shown[1].ids, ["c", "a", "b"]);
  const misses = mockReviewSelection({ ...base, filter: "missed", topic: "a" });
  assert.deepEqual(misses.shown.map((row) => row.number), [1, 3]);
  assert.deepEqual(misses.remaining.map((item) => item.id), ["x", "z"]);
  assert.deepEqual([...misses.topics], ["a", "b", "c"]);
});

test("flags can include questions answered correctly but never unlock retries or expose previous work", () => {
  const view = mockReviewSelection({ ...base, filter: "flagged" });
  assert.deepEqual(view.counts, { all: 3, missed: 2, flagged: 2 });
  assert.deepEqual(view.shown.map((row) => row.question.id), ["y", "z"]);
  assert.deepEqual(view.remaining.map((item) => item.id), ["z"]);
  assert.deepEqual(Object.keys(view.remaining[0]).sort(), ["id", "parts", "retry", "stem", "topic_id"]);
  assert.equal(mockReviewSelection({ ...base, filter: "flagged", flags: new Set() }).shown.length, 0);
  assert.equal(mockReviewSelection({ ...base, topic: "missing" }).remaining.length, 0);
});

test("the latest retry controls further practice without changing the submitted score or question order", () => {
  const retries = new Map([["x", true], ["z", false], ["unrelated", true]]);
  const after = mockReviewSelection({ ...base, retries });
  assert.equal(after.tried, 2);
  assert.equal(after.corrected, 1);
  assert.deepEqual(after.remaining.map((item) => item.id), ["z"]);
  assert.deepEqual(after.eligible.map((item) => item.id), ["x", "z"]);
  assert.deepEqual(after.shown.map((row) => row.question.attempt?.score), [0, 1, 0.5]);
  assert.equal(mockReviewSelection({ ...base, retries, topic: "b" }).corrected, 0);
  retries.set("x", false);
  assert.equal(mockReviewSelection({ ...base, retries }).remaining.length, 2);
});

test("missing and mismatched results never reveal another question's key or enter a retry", () => {
  const questions = [
    { ...question("a", 0), key: null },
    { ...question("b", 0), attempt: null },
    { ...question("c", 0), key: question("other", 0).key },
    { ...question("d", 0), attempt: question("other", 0).attempt },
    { ...question("e", 0), status: "flagged" },
    question("f", 0),
  ];
  const view = mockReviewSelection({ ...base, questions, reported: new Set(["f"]) });
  assert.deepEqual(questions.map(hasResult), [false, false, false, false, true, true]);
  assert.equal(view.counts.missed, 4);
  assert.deepEqual(view.eligible, []);
  assert.equal(view.tried, 0);
});
