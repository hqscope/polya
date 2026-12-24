import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SESSION_MINUTES, studySession, type PrepStep } from "../src/lib/study-session.ts";

test("every solo agenda fits the selected time and reserves most of it for practice", () => {
  for (const minutes of SESSION_MINUTES) {
    const { steps, completed, minutesLeft } = studySession(minutes, new Set());
    assert.deepEqual(steps.map((step) => step.id), ["recall", "practice", "check"]);
    assert.ok(steps.every((step) => Number.isInteger(step.minutes) && step.minutes > 0));
    assert.ok(steps[1].minutes > minutes / 2);
    assert.equal(completed, 0);
    assert.equal(minutesLeft, minutes);
  }
});

test("the estimate follows any completion order and respects a revised time budget", () => {
  const done = new Set<PrepStep>(["check", "recall"]);
  for (const [budget, expected] of [[15, 9], [30, 20], [60, 40]] as const) {
    const plan = studySession(budget, done);
    assert.equal(plan.completed, 2);
    assert.equal(plan.minutesLeft, expected);
  }
  done.add("practice");
  assert.equal(studySession(30, done).minutesLeft, 0);
  done.delete("recall");
  assert.equal(studySession(30, done).minutesLeft, 5);
});

test("the optional handoff is a plain link to an empty planner without a referrer", () => {
  const source = readFileSync(new URL("../src/components/study/StudySession.tsx", import.meta.url), "utf8");
  const anchor = source.match(/<a\s+[^>]+>/)?.[0] ?? "";
  assert.match(anchor, /href="https:\/\/mesh\.canvascope\.org\/study"/);
  assert.match(anchor, /target="_blank"/);
  assert.match(anchor, /rel="noopener noreferrer"/);
  assert.match(anchor, /referrerPolicy="no-referrer"/);
  assert.doesNotMatch(source, /next\/link|clipboard|fetch\(|window\.open|localStorage|sessionStorage/);
});
