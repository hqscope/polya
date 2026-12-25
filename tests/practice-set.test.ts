import assert from "node:assert/strict";
import { test } from "node:test";

import { mockPractice, quickPractice } from "../src/lib/practice-set.ts";
import type { ReviewQuestion } from "../src/lib/mock-exam.ts";
import type { AttemptRow, QuestionRow } from "../src/lib/study.ts";
import { RETRY_AFTER_MS, REVIEW_AFTER_MS } from "../supabase/functions/_shared/study-progress.ts";

const now = Date.parse("2026-12-21T10:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const topics = [{ id: "a", position: 0 }, { id: "b", position: 1 }];
const defaults = { now, topics, minutes: 15, attempts: [], reservedIds: new Set<string>() };

function question(id: string, topic_id = "a", overrides: Partial<QuestionRow> = {}): QuestionRow {
  return {
    id, topic_id, created_at: ago(10), stem: "Pick one.",
    parts: [{ kind: "mc", prompt: "Which is even?", options: ["1", "2"] }],
    status: "active", ...overrides,
  };
}

function attempt(question_id: string, ms: number, correct = false, topic_id = "a"): AttemptRow {
  return { question_id, topic_id, created_at: ago(ms), all_correct: correct, score: correct ? 1 : 0 };
}

test("a short set alternates topics and starts with the weakest", () => {
  const questions = [question("a1"), question("b1", "b"), question("b2", "b")];
  const attempts = [attempt("previous", 50, false, "b")];
  const plan = quickPractice({ ...defaults, questions, attempts });
  assert.deepEqual(plan.items.map((q) => q.id), ["b1", "a1", "b2"]);
  assert.equal(plan.minutes, 6);
  assert.deepEqual(questions.map((q) => q.id), ["a1", "b1", "b2"]);
});

test("misses wait a full day and a later success removes a retry", () => {
  const questions = ["new", "yesterday", "recent", "older", "resolved"].map((id) => question(id));
  const attempts = [
    attempt("recent", RETRY_AFTER_MS - 1),
    attempt("resolved", 2 * RETRY_AFTER_MS),
    attempt("yesterday", RETRY_AFTER_MS),
    attempt("resolved", 100, true),
    attempt("older", 3 * RETRY_AFTER_MS),
  ];
  const set = quickPractice({ ...defaults, questions, attempts });
  assert.deepEqual(set.items.map(({ id, retry }) => [id, retry]), [["older", true], ["yesterday", true], ["new", false]]);
});

test("a topic due for review is preferred even if it was solid", () => {
  const plan = quickPractice({
    ...defaults,
    topics: [topics[0]!, { id: "b", position: 1, stage: "exam_ready" }],
    attempts: [1, 2, 3].map((i) => attempt(String(i), REVIEW_AFTER_MS + i, true, "b")),
    questions: [question("new"), question("review", "b")],
    minutes: 3,
  });
  assert.deepEqual(plan.items.map((q) => q.id), ["review"]);
});

test("mock reservations, flagged questions, coach cards, duplicates and removed topics stay out", () => {
  const questions = [
    question("reserved"), question("flag", "a", { status: "flagged" }),
    question("coach", "a", { origin: "coach" }), question("deleted", "z"), question("empty", "a", { parts: [] }),
    question("keep", "a", { hide_topic: true }), question("keep"),
  ];
  const plan = quickPractice({ ...defaults, questions, reservedIds: new Set(["reserved"]) });
  assert.deepEqual(plan.items.map((q) => q.id), ["keep"]);
  assert.equal(plan.items[0]!.hide_topic, true);
});

test("the time estimate includes all parts and skips anything that won't fit", () => {
  const multi = question("multi", "a", {
    parts: [{ kind: "free_response", points: 2, prompt: "Explain." }, { kind: "numeric", prompt: "Compute." }],
  });
  const questions = [multi, question("short")];
  const small = quickPractice({ ...defaults, questions, minutes: 5 });
  assert.equal(small.minutes, 2);
  assert.deepEqual(small.items.map((q) => q.id), ["short"]);
  assert.equal(quickPractice({ ...defaults, questions, minutes: 10 }).minutes, 10);
  for (const minutes of [0, 1, -5, NaN]) {
    const plan = quickPractice({ ...defaults, questions, minutes });
    assert.deepEqual(plan.items, []);
    assert.equal(plan.minutes, 0);
  }
});

test("review only leaves spare time free instead of adding new questions", () => {
  const due = question("due", "a", { hide_topic: true });
  const input = {
    ...defaults, minutes: 5, questions: [question("new"), due],
    attempts: [attempt("due", RETRY_AFTER_MS)],
  };
  const set = quickPractice({ ...input, reviewOnly: true });
  assert.deepEqual(set.items.map((q) => q.id), ["due"]);
  assert.equal(set.items[0]?.retry, true);
  assert.equal(set.items[0]?.hide_topic, true);
  assert.equal(set.minutes, 2);
  assert.equal(set.reviewBudget, 5);
  assert.equal(set.newBudget, 5);
  assert.deepEqual(quickPractice(input).items.map((q) => q.id), ["due", "new"]);
});

test("suggest the smallest fitting budget for a missed question, even with a shorter new one", () => {
  const input = {
    ...defaults, minutes: 5,
    questions: [
      question("new"),
      question("due", "b", { parts: [{ kind: "free_response", points: 1, prompt: "Explain." }] }),
    ],
    attempts: [attempt("due", RETRY_AFTER_MS, false, "b")],
  };
  const mixed = quickPractice(input);
  assert.deepEqual(mixed.items.map((q) => q.id), ["new"]);
  assert.equal(mixed.reviewBudget, 10);
  const short = quickPractice({ ...input, reviewOnly: true });
  assert.deepEqual(short.items, []);
  assert.equal(short.reviewBudget, 10);
  const extended = quickPractice({ ...input, reviewOnly: true, minutes: 10 });
  assert.deepEqual(extended.items.map((q) => q.id), ["due"]);
  assert.equal(extended.minutes, 6);
});

test("neither the review filter nor a suggested time can reveal unavailable questions", () => {
  const questions = [
    question("reserved"), question("flagged", "a", { status: "flagged" }), question("deleted", "z"),
    question("coach", "a", { origin: "coach" }), question("later"), question("corrected"),
  ];
  const attempts = [
    ...questions.map((q) => attempt(q.id, RETRY_AFTER_MS)),
    attempt("later", RETRY_AFTER_MS - 1), attempt("corrected", 0, true),
  ];
  const plan = quickPractice({
    ...defaults, questions, attempts, reservedIds: new Set(["reserved"]), reviewOnly: true,
  });
  assert.deepEqual(plan.items, []);
  assert.equal(plan.newBudget, undefined);
  assert.equal(plan.reviewBudget, undefined);
});

test("a long question remains reachable at 30 min while larger sets stay out", () => {
  const written = { kind: "free_response", points: 1, prompt: "Explain." } as const;
  const input = {
    ...defaults,
    questions: [
      question("long", "a", { parts: [written, written, written] }),
      question("longer", "a", { parts: [written, written, written, written, written, written] }),
    ],
    attempts: [attempt("longer", RETRY_AFTER_MS)],
  };
  const plan = quickPractice(input);
  assert.deepEqual(plan.items, []);
  assert.equal(plan.newBudget, 30);
  assert.equal(plan.reviewBudget, undefined);
  const extended = quickPractice({ ...input, minutes: 30 });
  assert.deepEqual(extended.items.map((q) => q.id), ["long"]);
  assert.equal(extended.minutes, 16);
});

function review(id: string): ReviewQuestion {
  return {
    ...question(id),
    topic_ids: null, sources: [],
    attempt: { id: "attempt", question_id: id, responses: [{ kind: "mc", choice: 0 }], results: [], all_correct: false, score: 0 },
    key: { question_id: id, answers: [{ kind: "mc", correct: 1 }], explanation: "Two is even." },
  };
}

test("a submitted mock retries missed and partially right items without the old answers or key", () => {
  const partial = review("partial");
  partial.attempt!.score = 0.5;
  const correct = review("right");
  correct.attempt!.all_correct = true;
  const items = mockPractice([review("wrong"), partial, correct], new Set());
  assert.deepEqual(items.map((q) => q.id), ["wrong", "partial"]);
  assert.deepEqual(Object.keys(items[0]!).sort(), ["id", "parts", "retry", "stem", "topic_id"]);
  assert.equal(partial.attempt!.score, 0.5, "practice must leave the original score alone");
});

test("a retry requires matching question, attempt and key, and excludes reported items", () => {
  const items = mockPractice([
    { ...review("a"), attempt: null },
    { ...review("b"), key: null },
    { ...review("c"), key: review("other").key },
    { ...review("d"), attempt: review("other").attempt },
    { ...review("e"), status: "flagged" },
    review("f"),
  ], new Set(["f"]));
  assert.deepEqual(items, []);
});
