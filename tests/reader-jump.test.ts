import assert from "node:assert/strict";
import test from "node:test";

import { materialPassages, type MaterialUnit } from "../src/lib/materials.ts";
import { jumpDestination, jumpKinds } from "../src/lib/reader-jump.ts";
import { READER_PAGE_SIZE } from "../src/lib/reader-navigation.ts";
import { readingLocation } from "../src/lib/reading-history.ts";

function unit(ordinal: number, fields: Partial<MaterialUnit> = {}): MaterialUnit {
  return {
    ordinal, id: `passage-${ordinal}`, content: `Text ${ordinal}`, heading_path: null,
    page_start: null, page_end: null, t_start_ms: null, t_end_ms: null, ...fields,
  };
}

test("only offers locations found in the current readable text", () => {
  const plain = unit(0);
  const page = unit(1, { page_start: 4 });
  const transcript = unit(2, { t_start_ms: 0, page_start: 8 });
  assert.deepEqual(jumpKinds(materialPassages([plain], "")), ["Passage"]);
  assert.deepEqual(jumpKinds(materialPassages([plain, page], "")), ["Page", "Passage"]);
  assert.deepEqual(jumpKinds(materialPassages([transcript, { ...page, content: " " }], "")), ["Time", "Passage"]);
  const mixed = materialPassages([plain, page, transcript], "");
  assert.deepEqual(jumpKinds(mixed), ["Page", "Time", "Passage"]);
  assert.ok(jumpDestination(mixed, "Page", "8").error);
  assert.equal(jumpDestination(mixed, "Time", "0:00").passage, mixed[2]);
  assert.ok(jumpDestination(mixed, "Time", "0:01").error);
});

test("jump across windows by original passage number, preserving gaps and exact unit IDs", () => {
  const passages = materialPassages(Array.from({ length: 36 }, (_, n) => unit(n * 3)), "");
  for (const passage of passages) {
    const match = jumpDestination(passages, "Passage", String(passage.ordinal + 1));
    assert.equal(match.passage, passage);
    assert.equal(readingLocation(passages, match.passage.unitId, READER_PAGE_SIZE).page,
      Math.floor(passages.indexOf(passage) / READER_PAGE_SIZE));
    assert.ok(jumpDestination(passages, "Passage", String(passage.ordinal + 2)).error);
  }
  assert.ok(jumpDestination(passages.slice(2), "Passage", "1").error);
  assert.ok(jumpDestination([], "Passage", "1").error);
});

test("pick the first chunk on a page, preferring a matching start over a prior multi-page passage", () => {
  const passages = materialPassages([
    unit(0, { page_start: 3, page_end: 8 }),
    unit(1, { page_start: 8 }),
    unit(2, { page_start: 8 }),
    unit(3, { page_start: 14, page_end: 17 }),
  ], "");
  const page = (number: string) => jumpDestination(passages, "Page", number);
  assert.equal(page(" 003 ").passage, passages[0]);
  assert.equal(page("6").passage, passages[0]);
  assert.equal(page("8").passage, passages[1]);
  assert.equal(page("17").passage, passages[3]);
  assert.ok(page("9").error);
  assert.ok(page("18").error);
});

test("jump by displayed lecture time without crossing silent or missing intervals", () => {
  const passages = materialPassages([
    unit(0, { t_start_ms: 840, t_end_ms: 33_210 }),
    unit(4, { t_start_ms: 33_970, t_end_ms: 92_123 }),
    unit(5, { t_start_ms: 3_700_001, t_end_ms: 3_720_000 }),
  ], "");
  const at = (time: string) => jumpDestination(passages, "Time", time);
  assert.equal(at("00:00").passage, passages[0]);
  assert.equal(at("0:33").passage, passages[1]);
  assert.equal(at(" 1:32 ").passage, passages[1]);
  assert.equal(at("1:01:40").passage, passages[2]);
  assert.equal(at("61:45").passage, passages[2]);
  assert.equal(at("62:00").passage, passages[2]);
  assert.ok(at("1:33").error);
  assert.ok(at("62:01").error);
  for (const invalid of ["", "1", "0:1", "1:60", "1:60:00", "1:2:03", "2:10.01", "-1:59", "1:00 then 2:00"]) {
    assert.ok(at(invalid).error, invalid);
  }
});

test("invalid destination numbers never coerce into a real page or passage", () => {
  const passages = materialPassages([unit(0, { page_start: 1 })], "");
  for (const value of ["", " ", "-1", "0", "1e0", "+1", "0x1", "1.0", "1 of 3", "Infinity", "9007199254740992"]) {
    assert.ok(jumpDestination(passages, "Page", value).error);
    assert.ok(jumpDestination(passages, "Passage", value).error);
  }
});
