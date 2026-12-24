import { test } from "node:test";
import assert from "node:assert/strict";

import { emptyMockDraft, type MockQuestion } from "../src/lib/mock-exam.ts";
import { mockChecklist, nextUnfinished } from "../src/lib/mock-checklist.ts";

const questions: MockQuestion[] = [
  { id: "one", stem: "Numbers", parts: [{ kind: "numeric", prompt: "First" }] },
  { id: "two", stem: "Write", parts: [{ kind: "free_response", prompt: "Explain.", points: 5 }] },
  { id: "three", stem: "Multi", parts: [{ kind: "numeric", prompt: "First" }, { kind: "numeric", prompt: "Second" }] },
  { id: "four", stem: "Select", parts: [{ kind: "select_all", prompt: "Select", options: ["A", "B"] }] },
];

test("the final check combines flags and unfinished questions once in the original order", () => {
  const draft = emptyMockDraft(questions);
  draft.answers.one![0]!.numeric = "1";
  draft.answers.two![0]!.text = "My own reasoning";
  draft.answers.three![0]!.numeric = "5";
  draft.flagged = ["three", "two", "two", "unknown"];
  assert.deepEqual(mockChecklist(questions, draft), [
    { index: 1, status: "Answered", flagged: true },
    { index: 2, status: "Unfinished", flagged: true },
    { index: 3, status: "Blank", flagged: false },
  ]);
});

test("the checklist reflects edits without grading", () => {
  const draft = emptyMockDraft(questions);
  assert.equal(mockChecklist(questions, draft).length, 4);
  draft.answers.one![0]!.numeric = "not a valid number";
  draft.answers.two![0]!.text = "Short answer";
  draft.answers.three![0]!.numeric = "2";
  draft.answers.three![1]!.numeric = "5";
  draft.answers.four![0]!.select = [1];
  assert.deepEqual(mockChecklist(questions, draft), []);
  draft.flagged.push("one");
  assert.deepEqual(mockChecklist(questions, draft), [{ index: 0, status: "Answered", flagged: true }]);
  draft.answers.one![0]!.numeric = " ";
  assert.deepEqual(mockChecklist(questions, draft), [{ index: 0, status: "Blank", flagged: true }]);
});

test("next unfinished skips completed flags and wraps to partial work without changing answers", () => {
  const draft = emptyMockDraft(questions);
  draft.answers.two[0].text = "An attempt";
  draft.answers.three[0].numeric = "5";
  draft.flagged = ["two", "three"];
  const saved = structuredClone(draft);
  assert.equal(nextUnfinished(questions, draft), 2);
  assert.equal(nextUnfinished(questions, { ...draft, current: 2 }), 3);
  assert.equal(nextUnfinished(questions, { ...draft, current: 3 }), 0);
  assert.deepEqual(draft, saved);
  draft.answers.one[0].numeric = "9";
  assert.equal(nextUnfinished(questions, { ...draft, current: 3 }), 2);
});

test("there is no jump when everything else has an answer", () => {
  assert.equal(nextUnfinished([], emptyMockDraft([])), null);
  assert.equal(nextUnfinished(questions.slice(0, 1), emptyMockDraft(questions)), null);
  const draft = emptyMockDraft(questions);
  draft.answers.one[0].numeric = " ";
  draft.answers.two[0].text = "Done";
  draft.answers.three.forEach((part) => { part.numeric = "4"; });
  draft.answers.four[0].select = [0];
  assert.equal(nextUnfinished(questions, draft), null);
  draft.answers.one[0].numeric = "0";
  draft.flagged = questions.map((q) => q.id);
  assert.equal(nextUnfinished(questions, draft), null);
});
