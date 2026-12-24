import assert from "node:assert/strict";
import test from "node:test";

import { readerPage, READER_PAGE_SIZE } from "../src/lib/reader-navigation.ts";

const page = READER_PAGE_SIZE;
const items = Array.from({ length: page * 2 + 1 }, (_, n) => ({ unitId: `unit-${n}`, ordinal: 3 * n + 11 }));

test("next and previous cross page boundaries with the approved passage in focus", () => {
  const last = readerPage(items, 0, items[page - 1].unitId);
  assert.equal(last.visible.length, page);
  assert.equal(last.index, page - 1);
  assert.deepEqual(last.next, { page: 1, target: items[page].unitId, focus: true });
  const first = readerPage(items, 1, items[page].unitId);
  assert.equal(first.index, page);
  assert.equal(first.start, page);
  assert.deepEqual(first.previous, { page: 0, target: items[page - 1].unitId, focus: true });
});

test("search uses the ordered matches, including compacted and reordered results", () => {
  const results = items.filter((_, index) => index % 2 === 0).reverse();
  const selected = readerPage(results, 0, results[1].unitId);
  assert.equal(selected.index, 1);
  assert.equal(selected.previous?.target, results[0].unitId);
  assert.equal(selected.next?.target, results[2].unitId);
  assert.equal(readerPage(results, 0, results[page - 1].unitId).next?.target, results[page].unitId);
});

test("missing and out-of-page positions fall back to the displayed page", () => {
  for (const target of [undefined, "other-file", items[0].unitId]) {
    const result = readerPage(items, 1, target);
    assert.equal(result.index, page);
    assert.equal(result.next?.target, items[page + 1].unitId);
  }
});

test("boundaries, single passages and empty search cannot navigate out of the fresh result", () => {
  assert.equal(readerPage(items, 0).previous, undefined);
  assert.equal(readerPage(items, 2).next, undefined);
  for (const result of [readerPage([], 0), readerPage(items.slice(0, 1), 0)]) {
    assert.equal(result.next, undefined);
    assert.equal(result.previous, undefined);
  }
});
