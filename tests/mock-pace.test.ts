import assert from "node:assert/strict";
import { test } from "node:test";

import { answeredCount, emptyMockDraft, remainingMs, type MockQuestion } from "../src/lib/mock-exam.ts";
import { mockPace } from "../src/lib/mock-pace.ts";

const minute = 60_000;

test("preflight splits the working time after the chosen review reserve", () => {
  assert.equal(mockPace(30 * minute, 6, 0), "5 min each · 6 questions left");
  assert.equal(mockPace(32 * minute, 6, 5), "4 min 30 sec each · 6 questions left");
  assert.equal(mockPace(30 * minute, 6, 5), "4 min each · 6 questions left");
  assert.equal(mockPace(180 * minute, 2, 10), "85 min each · 2 questions left");
});

test("a partial answer still needs time, a complete flagged answer goes to review", () => {
  const questions: MockQuestion[] = [
    { id: "a", stem: "", parts: [{ kind: "numeric", prompt: "" }, { kind: "mc", prompt: "", options: ["a", "b"] }] },
    { id: "b", stem: "", parts: [{ kind: "numeric", prompt: "" }] },
  ];
  const draft = emptyMockDraft(questions);
  const estimate = () => mockPace(9 * minute, questions.length - answeredCount(questions, draft), 2);
  draft.answers.a[0].numeric = "1";
  draft.flagged.push("a");
  assert.equal(estimate(), "3 min 30 sec each · 2 questions left");
  draft.answers.a[1].mc = 0;
  assert.equal(estimate(), "7 min for one question");
  draft.answers.b[0].numeric = "0";
  assert.equal(estimate(), "All answered. Use the time left to review.");
  draft.answers.a[1].mc = null;
  assert.equal(estimate(), "7 min for one question");
});

test("resume uses the corrected deadline, including a jump into review time", () => {
  const due = "2026-12-24T12:00:00Z";
  const now = Date.parse("2026-12-24T11:50:00Z");
  const pace = (elapsed: number) => mockPace(remainingMs(due, 2 * minute, now + elapsed), 4, 5);
  assert.equal(pace(0), "45 sec each · 4 questions left");
  assert.equal(pace(2 * minute + 1), "Under 15 sec each · 4 questions left");
  assert.equal(pace(3 * minute), "In your review time · 4 unfinished");
  assert.equal(pace(8 * minute - 1), "In your review time · 4 unfinished");
  assert.equal(pace(8 * minute), null);
});

test("estimates never round past the deadline or display a broken timer", () => {
  assert.equal(mockPace(15_000, 1, 0), "15 sec for one question");
  assert.equal(mockPace(14_999, 1, 0), "Under 15 sec for one question");
  for (const left of [0, -1, NaN, Infinity]) assert.equal(mockPace(left, 2, 0), null);
  for (const count of [-1, 0.5, NaN, Infinity]) assert.equal(mockPace(minute, count, 0), null);
});
