import assert from "node:assert/strict";
import test from "node:test";
import { findInChat, stepMatch } from "../src/lib/chat-find.ts";

test("finds every occurrence in chat order, including repeated ones in a long reply", () => {
  assert.deepEqual(findInChat(["Ask now?", "Ask me. Ask again.", "", "🏀 ask"], "  AsK  "), [
    { message: 0, start: 0, end: 3 },
    { message: 1, start: 0, end: 3 },
    { message: 1, start: 8, end: 11 },
    { message: 3, start: 3, end: 6 },
  ]);
});

test("a phrase can cross emphasis or a line break but never a message boundary", () => {
  assert.deepEqual(findInChat(["sample\n  mean", "sample", "mean"], "sample mean"), [
    { message: 0, start: 0, end: 13 },
  ]);
  assert.deepEqual(findInChat(["question", "answer"], "  \t"), []);
  assert.deepEqual(findInChat([], "sample"), []);
});

test("math, citations and punctuation are literal, with original offsets for highlighting", () => {
  const line = "Ask about P(A|B), (x+1)^2, .* or [1].";
  for (const query of ["P(A|B)", "(x+1)^2", ".*", "[1]"]) {
    const matches = findInChat([line], query);
    assert.equal(matches.length, 1);
    assert.equal(line.slice(matches[0].start, matches[0].end), query);
  }
});

test("navigation wraps on both ends and stays stable for zero or one result", () => {
  assert.equal(stepMatch(0, 3, -1), 2);
  assert.equal(stepMatch(1, 3, -1), 0);
  assert.equal(stepMatch(2, 3, 1), 0);
  assert.equal(stepMatch(0, 3, 1), 1);
  for (const count of [0, 1]) {
    assert.equal(stepMatch(0, count, -1), 0);
    assert.equal(stepMatch(0, count, 1), 0);
  }
});
