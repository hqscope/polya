import { test } from "node:test";
import assert from "node:assert/strict";

import {
  countCacheBreakpoints,
  historyFetchLimit,
  historyWindowSize,
  historyWindowStart,
  withHistoryBreakpoint,
} from "../supabase/functions/_shared/history-cache.ts";
import { buildSystemBlocks } from "../supabase/functions/_shared/prompts.ts";
import { buildCoachSystemBlocks } from "../supabase/functions/_shared/coach-prompts.ts";

test("window start: 0 up to 12 rows, then moves in steps of 6", () => {
  const cases: [number, number][] = [
    [0, 0], [1, 0], [12, 0], [13, 0], [17, 0], [18, 6], [23, 6], [24, 12], [29, 12], [30, 18], [100, 84],
  ];
  for (const [total, start] of cases) assert.equal(historyWindowStart(total, 12), start, `total ${total}`);
  assert.equal(historyWindowStart(Number.NaN, 12), 0);
});

test("window size stays between 12 and 17 once a conversation is long enough", () => {
  for (let total = 12; total <= 200; total++) {
    const size = historyWindowSize(total, 12);
    assert.ok(size >= 12 && size <= 17, `total ${total} -> ${size}`);
    assert.ok(size <= historyFetchLimit(12));
  }
  assert.equal(historyWindowSize(5, 12), 5);
  assert.equal(historyWindowSize(0, 12), 0);
  assert.equal(historyFetchLimit(12), 17);
});

test("the window start only changes every 6 rows, so most turns extend the previous prefix", () => {
  // A turn adds two rows (student + reply); the start moves on 1 turn in 3.
  let moves = 0;
  for (let total = 12; total < 72; total += 2) {
    if (historyWindowStart(total + 2, 12) !== historyWindowStart(total, 12)) moves++;
  }
  assert.equal(moves, 10);
});

test("breakpoint goes on the last history message, as a text block; earlier messages unchanged", () => {
  const history = [
    { role: "user" as const, content: "What is a p-value?" },
    { role: "assistant" as const, content: "Start from the null hypothesis." },
  ];
  const marked = withHistoryBreakpoint(history);
  assert.deepEqual(marked[0], history[0]);
  assert.deepEqual(marked[1], {
    role: "assistant",
    content: [{ type: "text", text: "Start from the null hypothesis.", cache_control: { type: "ephemeral" } }],
  });
  assert.equal(history[1]!.content, "Start from the null hypothesis.", "input not mutated");
  assert.deepEqual(withHistoryBreakpoint([]), []);
  assert.deepEqual(withHistoryBreakpoint([{ role: "assistant", content: "" }]), [{ role: "assistant", content: "" }]);
});

test("the same rows render byte-identically, so the next turn's prefix matches", () => {
  const rows = [
    { role: "user" as const, content: "a" },
    { role: "assistant" as const, content: "b" },
  ];
  const turnN = withHistoryBreakpoint(rows);
  const turnN1 = withHistoryBreakpoint([...rows, { role: "user", content: "c" }, { role: "assistant", content: "d" }]);
  // Up to the old breakpoint the text is the same; only the marker moved.
  assert.equal(JSON.stringify(turnN1.slice(0, 1)), JSON.stringify(turnN.slice(0, 1)));
  assert.equal((turnN1[1] as { content: string }).content, "b");
});

test("breakpoint count: tutor 3 (two system + history), coach 3 (policy + history + user turn)", () => {
  const history = withHistoryBreakpoint([
    { role: "user", content: "q" },
    { role: "assistant", content: "a" },
  ]);
  const tutor = {
    system: buildSystemBlocks("Data 100", "guided", null),
    messages: [...history, { role: "user", content: "next" }],
  };
  assert.equal(countCacheBreakpoints(tutor), 3);
  const coach = {
    tools: [{ name: "search_course" }],
    system: buildCoachSystemBlocks("STAT 134", "guided", null),
    messages: [...history, { role: "user", content: [{ type: "text", text: "next", cache_control: { type: "ephemeral" } }] }],
  };
  assert.equal(countCacheBreakpoints(coach), 3);
});
