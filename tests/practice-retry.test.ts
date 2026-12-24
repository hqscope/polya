import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { Confidence } from "../src/lib/practice-confidence.ts";
import { checkRetry, retryIds } from "../src/lib/practice-retry.ts";
import { emptyDraft, type GradedAttempt, type PublicPart } from "../src/lib/study.ts";

const parts: PublicPart[] = [
  { kind: "numeric", prompt: "Half of eight?" },
  { kind: "mc", prompt: "Which is odd?", options: ["4", "5"] },
  { kind: "select_all", prompt: "Which are even?", options: ["2", "3", "4"] },
  { kind: "free_response", prompt: "How can you check?", points: 2 },
];
const keys: GradedAttempt["answers"] = [
  { kind: "numeric", value: 4, expr: "8/2" },
  { kind: "mc", correct: 1 },
  { kind: "select_all", correct: [0, 2] },
  { kind: "free_response", model_answer: "Divide by two.", points: 2, rubric: ["Test divisibility."] },
];
const drafts = [
  { ...emptyDraft(), numeric: "2 + 2" },
  { ...emptyDraft(), mc: 1 },
  { ...emptyDraft(), select: [2, 0] },
  { ...emptyDraft(), text: "I would look for a remainder." },
];
const missed = { graded: { all_correct: false, score: 0.75, answers: keys } };
const right = { graded: { all_correct: true, score: 1, answers: keys } };

test("retry includes each checked miss and unsure answer once, in original order", () => {
  const items = ["miss", "unsure", "right", "both", "miss", "sure", "skipped"].map((id) => ({ id, parts }));
  const predictions = new Map<string, Confidence>([
    ["both", "unsure"], ["sure", "sure"], ["skipped", "unsure"], ["unsure", "unsure"],
  ]);
  const answers = new Map([["outside", missed], ["both", missed], ["right", right], ["miss", missed], ["unsure", right], ["sure", missed]]);
  const snapshot = structuredClone(answers);
  assert.deepEqual(retryIds(items, predictions, answers, new Set()), ["miss", "unsure", "both", "sure"]);
  assert.deepEqual(retryIds(items, predictions, answers, new Set(["miss", "both"])), ["unsure", "sure"]);
  assert.deepEqual(retryIds(items, predictions, new Map(), new Set()), []);
  assert.deepEqual(answers, snapshot);
});

test("skip reported, empty or incompatible questions, even if marked unsure", () => {
  const items = [
    { id: "flagged", parts }, { id: "empty", parts: [] },
    { id: "short", parts: parts.slice(0, 2) }, { id: "reordered", parts: [...parts].reverse() },
  ];
  const predictions = new Map<string, Confidence>(items.map(({ id }) => [id, "unsure"]));
  const answers = new Map(items.map(({ id }) => [id, missed]));
  assert.deepEqual(retryIds(items, predictions, answers, new Set(["flagged"])), []);
});

test("an incomplete or invalid part cannot reveal even the checked parts", () => {
  for (const blank of [0, 1, 3]) {
    const incomplete = drafts.map((draft, i) => i === blank ? emptyDraft() : draft);
    const result = checkRetry(parts, keys, incomplete);
    assert.equal(result.ok, false);
    assert.equal("results" in result, false);
  }
  for (const result of [
    checkRetry(parts, keys, drafts.slice(0, 2)),
    checkRetry(parts, keys, [{ ...emptyDraft(), numeric: "2+" }, ...drafts.slice(1)]),
    checkRetry(parts, keys.slice(0, 2), drafts),
    checkRetry(parts, [...keys].reverse(), drafts),
    checkRetry([], [], []),
  ]) {
    assert.equal(result.ok, false);
    assert.equal("results" in result, false);
  }
});

test("use the same numeric tolerance and choice rules, without scoring written responses", () => {
  const snapshot = structuredClone({ keys, drafts });
  const result = checkRetry(parts, keys, drafts);
  assert.ok(result.ok);
  assert.equal(result.right, 3);
  assert.equal(result.checked, 3);
  assert.equal(result.results[3], null);
  assert.equal(JSON.stringify(result).includes("Divide by two."), false);
  assert.deepEqual({ keys, drafts }, snapshot);
  const changed = checkRetry(parts, keys, [
    { ...emptyDraft(), numeric: "4.01" },
    { ...emptyDraft(), mc: 0 },
    emptyDraft(), // choosing none is valid for select-all
    drafts[3],
  ]);
  assert.ok(changed.ok);
  assert.equal(changed.right, 1);
  assert.equal(changed.checked, 3);
});

test("a written-only retry is a comparison with zero automatically checked parts", () => {
  assert.deepEqual(checkRetry(parts.slice(3), keys.slice(3), drafts.slice(3)), {
    ok: true, checked: 0, right: 0, results: [null],
  });
});

test("new retries start blank and keep new answers out of submissions and storage", () => {
  const source = readFileSync(new URL("../src/components/study/PracticeRetry.tsx", import.meta.url), "utf8");
  assert.match(source, /question\.parts\.map\(emptyDraft\)/);
  assert.match(source, /partKey=\{check\?\.ok \? keys\[i\] : null\}/);
  assert.doesNotMatch(source, /initialResponses|onAttempt|invokeFunction|fetch\(|localStorage|sessionStorage|navigator\.|clipboard/);
});
