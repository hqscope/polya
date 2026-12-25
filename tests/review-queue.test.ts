import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewQueue, reviewScore, reviewWait, shortReview } from "../src/lib/review-queue.ts";
import type { AttemptRow, QuestionRow } from "../src/lib/study.ts";
import { RETRY_AFTER_MS } from "../supabase/functions/_shared/study-progress.ts";

const now = Date.parse("2026-12-22T00:00:00Z");
const day = RETRY_AFTER_MS;
const ago = (ms: number) => new Date(now - ms).toISOString();
const topics = [{ id: "a", title: "Angles" }, { id: "b", title: "Vectors" }, { id: "c", title: "Mixed topic" }];
const defaults = { topics, now, reservedIds: new Set<string>() };

function question(id: string, overrides: Partial<QuestionRow> = {}): QuestionRow {
  return {
    id, topic_id: "a", created_at: ago(5 * day), stem: "Compute this.",
    parts: [{ kind: "numeric", prompt: "What is 2 + 2?" }],
    status: "active", ...overrides,
  };
}

function attempt(question_id: string, age: number, score = 0): AttemptRow {
  return { question_id, topic_id: "a", score, all_correct: score === 1, created_at: ago(age) };
}

test("only the latest attempt decides whether a prior miss is old enough", () => {
  const questions = ["today", "old", "older", "reset", "never", "first-right"].map((id) => question(id));
  const attempts = [
    attempt("reset", 4 * day), attempt("reset", 3 * day, 1), attempt("today", day - 1), attempt("old", day),
    attempt("older", 3 * day), attempt("first-right", 2 * day, 1), attempt("reset", 1, 0.75),
  ];
  const snapshot = structuredClone({ questions, attempts });
  const queue = reviewQueue({ ...defaults, questions, attempts });
  assert.deepEqual(queue.due.map((r) => r.item.id), ["older", "old"]);
  assert.deepEqual(queue.later.map((r) => [r.item.id, r.latestScore]), [["today", 0], ["reset", 0.75]]);
  assert.deepEqual(queue.corrected, []);
  assert.deepEqual({ questions, attempts }, snapshot);
});

test("a recovery needs the same question and reports the last miss before success", () => {
  const questions = ["one", "two", "three"].map((id) => question(id));
  const attempts = [
    attempt("one", 3 * day), attempt("two", day, 1), attempt("three", 3 * day), attempt("two", 2 * day),
    attempt("three", 3, 1), attempt("three", day, 0.5), attempt("three", 4, 1),
  ];
  const queue = reviewQueue({ ...defaults, questions, attempts });
  assert.deepEqual(queue.due.map((r) => r.item.id), ["one"]);
  assert.deepEqual(queue.corrected.map((r) => [r.item.id, r.missedScore, r.latestScore]), [["three", 0.5, 1], ["two", 0, 1]]);
});

test("reports, active mock reservations, coach cards, removed topics and stale rows stay out", () => {
  const questions = [
    question("reserved"), question("removed", { topic_id: "absent" }), question("flagged", { status: "flagged" }),
    question("coach", { origin: "coach" }), question("empty", { parts: [] }), question("invalid"), question("keep"), question("keep"),
  ];
  const attempts = questions.map((q) => q.id === "invalid" ? { ...attempt(q.id, day), created_at: "invalid" } : attempt(q.id, day));
  const queue = reviewQueue({ ...defaults, questions, attempts, reservedIds: new Set(["reserved"]) });
  assert.deepEqual(queue.due.map((r) => r.item.id), ["keep"]);
  assert.deepEqual(queue.later, []);
  assert.deepEqual(queue.corrected, []);
});

test("mixed prompts have no topic label, prior sources, keys or responses", () => {
  const q = { ...question("one", { hide_topic: true }), answers: ["prior key"], responses: ["prior response"], explanation: "prior help", sources: ["prior source"] };
  const row = reviewQueue({ ...defaults, questions: [q], attempts: [attempt(q.id, day)] }).due[0]!;
  assert.equal(row.topicTitle, "Mixed practice");
  assert.equal(row.topicKey, "mixed");
  assert.equal(row.item.hide_topic, true);
  assert.equal(row.item.retry, true);
  assert.deepEqual(Object.keys(row.item).sort(), ["hide_topic", "id", "parts", "retry", "stem", "topic_id"]);
});

test("a short review starts with the oldest miss and covers different topics when possible", () => {
  const questions = ["a", "a", "a", "b", "c"].map((topic_id, i) => question(String(i), { topic_id }));
  const attempts = questions.map((q, i) => attempt(q.id, day + 10 - i));
  const queue = reviewQueue({ ...defaults, questions, attempts });
  assert.deepEqual(shortReview(queue.due).map((r) => r.item.id), ["0", "3", "4"]);
  assert.deepEqual(shortReview(queue.due.slice(0, 4)).map((r) => r.item.id), ["0", "3", "1"]);
  assert.deepEqual(shortReview(queue.due.slice(0, 2)).map((r) => r.item.id), ["0", "1"]);
  assert.deepEqual(shortReview([]), []);
});

test("time to retry rounds up and respects the day boundary", () => {
  assert.equal(reviewWait(now, now), "In 24 hr");
  assert.equal(reviewWait(now - day + 60_001, now), "In 2 min");
  assert.equal(reviewWait(now - day + 1, now), "In 1 min");
  assert.equal(reviewWait(now - day, now), "Due now");
});

test("partial credit never rounds to a perfect or empty score", () => {
  assert.deepEqual([0, 0.002, 0.499, 0.9999, 1].map(reviewScore), ["0%", "<1%", "50%", ">99%", "100%"]);
});
