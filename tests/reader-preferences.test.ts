import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_READER, LINE_SPACING, loadReaderPreferences, saveReaderPreferences, TEXT_SIZES,
} from "../src/lib/reader-preferences.ts";

test("all reading styles round trip without storing course, activity or identity", () => {
  const items = new Map<string, string>();
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
  };
  for (const size of TEXT_SIZES) {
    for (const spacing of LINE_SPACING) {
      const input = { size, spacing, source: "Private chapter", user: "Reader", query: "fitness", courseId: "course" };
      assert.equal(saveReaderPreferences(input, storage), true);
      assert.deepEqual(loadReaderPreferences(storage), { size, spacing });
      assert.deepEqual([...items.entries()], [["polya.reader-style.v1", JSON.stringify({ size, spacing })]]);
    }
  }
});

test("missing, corrupt and unexpected values fall back to readable defaults", () => {
  const read = (raw: string | null) => loadReaderPreferences({ getItem: () => raw });
  for (const raw of [null, "", "{", "[]", "null", "55", "true", "{}", '{"size":"18","spacing":-2}', '{"size":100000,"spacing":"2"}']) {
    assert.deepEqual(read(raw), DEFAULT_READER);
  }
  assert.deepEqual(read('{"size":21,"spacing":0,"query":"private"}'), { size: 21, spacing: DEFAULT_READER.spacing });
  assert.deepEqual(read('{"size":-3,"spacing":1.5}'), { size: DEFAULT_READER.size, spacing: 1.5 });
});

test("blocked storage and full quotas do not throw or discard the in-memory selection", () => {
  const blocked = () => { throw new Error("Storage unavailable"); };
  const style = { size: 18, spacing: 2 } as const;
  assert.deepEqual(loadReaderPreferences({ getItem: blocked }), DEFAULT_READER);
  assert.equal(saveReaderPreferences(style, { setItem: blocked }), false);
  assert.deepEqual(style, { size: 18, spacing: 2 });
});
