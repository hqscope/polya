import assert from "node:assert/strict";
import { test } from "node:test";

import { JsonItems } from "../supabase/functions/_shared/json-items.ts";

const reply = JSON.stringify({
  questions: [
    { stem: 'Say "}]" and \\( \\frac{1}{2} \\)', parts: [{ options: [{ text: "a" }] }] },
    { stem: "Second", parts: [] },
  ],
});

test("each item is handed over the moment it closes, however the text is split", () => {
  const firstEnds = reply.indexOf(',{"stem":"Second"');
  for (const size of [1, 3, 7, reply.length]) {
    const items = new JsonItems();
    const seen: { stem: string; at: number }[] = [];
    for (let at = 0; at < reply.length; at += size) {
      for (const item of items.push(reply.slice(at, at + size))) seen.push({ stem: (item as { stem: string }).stem, at });
    }
    assert.deepEqual(seen.map(({ stem }) => stem), ['Say "}]" and \\( \\frac{1}{2} \\)', "Second"]);
    if (size === 1) assert.equal(seen[0]!.at, firstEnds - 1);
  }
});

test("an item cut off halfway is never handed over", () => {
  const items = new JsonItems();
  assert.equal(items.push(reply.slice(0, reply.length - 6)).length, 1);
});
