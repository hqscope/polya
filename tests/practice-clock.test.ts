import assert from "node:assert/strict";
import { test } from "node:test";

import { formatRemaining } from "../src/lib/mock-exam.ts";
import { PRACTICE_MINUTES, practiceClock, startClock } from "../src/lib/practice-clock.ts";

test("the timer uses the selected budget, with the last fraction of a second visible", () => {
  for (const minutes of PRACTICE_MINUTES) {
    assert.equal(formatRemaining(startClock(minutes, 12).left), `${minutes}:00`);
  }
  assert.equal(formatRemaining(60_001), "1:01");
  assert.equal(formatRemaining(1), "0:01");
  assert.equal(formatRemaining(0), "0:00");
});

test("tab interruptions and explicit pauses keep time remaining, even with queued ticks", () => {
  const start = startClock(15, 10);
  const delayed = practiceClock(start, { type: "tick", now: 9_010 });
  const paused = practiceClock(delayed, { type: "pause", now: 10_400 });
  assert.deepEqual(paused, { left: 889_610, runningSince: null });
  for (const type of ["pause", "tick", "extend"] as const) {
    assert.equal(practiceClock(paused, { type, now: 3_000_000 }), paused);
  }
  const resumed = practiceClock(paused, { type: "resume", now: 3_000_000 });
  assert.equal(practiceClock(resumed, { type: "tick", now: 2_999_999 }), resumed);
  assert.equal(practiceClock(resumed, { type: "tick", now: 3_000_800 }).left, 888_810);
});

test("running out of time stays at zero until the student explicitly adds five minutes", () => {
  for (const type of ["tick", "pause"] as const) {
    const done = practiceClock(startClock(5, 0), { type, now: 300_150 });
    assert.deepEqual(done, { left: 0, runningSince: null });
    assert.equal(practiceClock(done, { type: "resume", now: 400_000 }), done);
    assert.equal(practiceClock(done, { type: "tick", now: 400_000 }), done);
    const more = practiceClock(done, { type: "extend", now: 400_000 });
    assert.deepEqual(more, { left: 300_000, runningSince: 400_000 });
    assert.equal(practiceClock(more, { type: "extend", now: 400_000 }), more);
  }
});
