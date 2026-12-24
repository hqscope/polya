import assert from "node:assert/strict";
import test from "node:test";
import {
  BOOKMARK_LIMIT, changeHistory, readingKey, readingLocation, readHistory, type ReadingMark,
} from "../src/lib/reading-history.ts";

const id = (n: number) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const sourceId = id(1);
const mark = (n: number): ReadingMark => ({ sourceId, unitId: id(n), at: n });
const empty = { positions: [], bookmarks: [] };

test("reading keys are scoped to an opaque signed-in user and course", () => {
  assert.notEqual(readingKey(id(1), id(2)), readingKey(id(2), id(1)));
  assert.notEqual(readingKey(id(1), id(2)), readingKey(id(1), id(3)));
  assert.notEqual(readingKey(id(1), id(2)), readingKey(id(3), id(2)));
  assert.equal(readingKey("someone@example.invalid", id(1)), null);
  assert.equal(readingKey(id(1), "Data and Society"), null);
});

test("invalid local state is ignored and no content, URLs, names or ordinals survive a read", () => {
  for (const raw of [null, "", "{", "[]", "3", "false", "{}", '{"positions":"x","bookmarks":[null]}']) {
    assert.deepEqual(readHistory(raw), empty);
  }
  const row = { ...mark(7), title: "Private chapter", content: "A snippet", url: "https://reader.invalid/", ordinal: 70 };
  const invalid = [null, {}, { ...row, sourceId: "chapter" }, { ...row, unitId: "text" },
    { ...row, at: "today" }, { ...row, at: -1 }, { ...row, at: 4.25 }];
  const rows = [...invalid, row, mark(5), row];
  assert.deepEqual(readHistory(JSON.stringify({ positions: rows, bookmarks: rows })), {
    positions: [mark(7)], bookmarks: [mark(7), mark(5)],
  });
  assert.equal(changeHistory(empty, { kind: "read", sourceId: "wrong", unitId: id(1) }, 1), empty);
  assert.equal(changeHistory(empty, { kind: "bookmark", sourceId, unitId: "wrong" }, 1), empty);
});

test("returning to one file changes only that position and leaves independent bookmarks in place", () => {
  const first = changeHistory(empty, { kind: "read", sourceId, unitId: id(3) }, 3);
  const second = changeHistory(first, { kind: "read", sourceId: id(2), unitId: id(4) }, 4);
  const bookmarked = changeHistory(second, { kind: "bookmark", sourceId, unitId: id(6) }, 6);
  assert.deepEqual(bookmarked.positions, second.positions);
  const resumed = changeHistory(bookmarked, { kind: "read", sourceId, unitId: id(5) }, 5);
  assert.deepEqual(resumed.positions, [mark(5), { sourceId: id(2), unitId: id(4), at: 4 }]);
  assert.equal(changeHistory(resumed, { kind: "read", sourceId, unitId: id(5) }, 7), resumed);
  const previous = changeHistory(resumed, { kind: "forget", sourceId }, 8);
  assert.deepEqual(previous.bookmarks, [mark(6)]);
  assert.deepEqual(previous.positions, [second.positions[0]]);
  assert.deepEqual(changeHistory(previous, { kind: "remove", sourceId, unitId: id(6) }, 9).bookmarks, []);
});

test("bookmarks are idempotent by file and passage, even with two tabs open", () => {
  let history = readHistory(null);
  for (const n of [1, 2, 3, 2]) history = changeHistory(history, { kind: "bookmark", sourceId, unitId: id(n) }, n);
  assert.deepEqual(history.bookmarks, [mark(2), mark(3), mark(1)]);
  history = changeHistory(history, { kind: "bookmark", sourceId: id(9), unitId: id(2) }, 4);
  for (let i = 0; i < 2; i++) history = changeHistory(history, { kind: "remove", sourceId, unitId: id(2) }, 5);
  assert.deepEqual(history.bookmarks, [{ sourceId: id(9), unitId: id(2), at: 4 }, mark(3), mark(1)]);
});

test("a full list cannot evict a bookmark for another question", () => {
  const entries = Array.from({ length: BOOKMARK_LIMIT + 1 }, (_, i) => mark(i + 1));
  const history = readHistory(JSON.stringify({ bookmarks: entries }));
  assert.equal(history.bookmarks.length, BOOKMARK_LIMIT);
  assert.equal(changeHistory(history, { kind: "bookmark", sourceId, unitId: id(800) }, 9), history);
  const reduced = changeHistory(history, { kind: "remove", sourceId, unitId: id(2) }, 100);
  assert.equal(changeHistory(reduced, { kind: "bookmark", sourceId, unitId: id(800) }, 800).bookmarks[0].unitId, id(800));
});

test("removing unavailable bookmarks only touches the IDs reviewed for this file", () => {
  const elsewhere = { ...mark(5), sourceId: id(3) };
  const history = { positions: [mark(6)], bookmarks: [mark(5), mark(6), elsewhere, mark(7)] };
  const updated = changeHistory(history, { kind: "removeMissing", sourceId, unitIds: new Set([id(5), id(7)]) }, 10);
  assert.deepEqual(updated.bookmarks, [mark(6), elsewhere]);
  assert.deepEqual(updated.positions, history.positions);
});

test("the approved passages determine navigation after pagination, reordering, reimport or a policy change", () => {
  const visible = Array.from({ length: 23 }, (_, i) => mark(4 * i + 1));
  const target = visible[17].unitId;
  assert.deepEqual(readingLocation(visible, target, 8), { page: 2, missing: false });
  assert.deepEqual(readingLocation(visible.toReversed(), target, 8), { page: 0, missing: false });
  assert.deepEqual(readingLocation(visible.slice(0, 16), target, 8), { page: 0, missing: true });
  assert.deepEqual(readingLocation(visible, undefined, 8), { page: 0, missing: false });
  assert.deepEqual(readingLocation([], target, 8), { page: 0, missing: true });
});
