import assert from "node:assert/strict";
import { test } from "node:test";

import { inOrder, saveTick } from "../src/lib/in-order.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("ticks for one exam are saved one at a time, so none overwrites another", async () => {
  let saved: string[] = [];
  const tick = (id: string) => inOrder("exam", async () => {
    const read = saved;
    await pause(5);
    saved = [...read, id];
  });
  await Promise.all([tick("a"), tick("b"), tick("c")]);
  assert.deepEqual(saved, ["a", "b", "c"]);
});

test("a failed tick reports to its own caller and the next one still goes", async () => {
  const failed = inOrder("exam", () => Promise.reject(new Error("offline")));
  const next = inOrder("exam", async () => "saved");
  await assert.rejects(failed, /offline/);
  assert.equal(await next, "saved");
});

test("another exam doesn't wait", async () => {
  const slow = inOrder("one", () => pause(50).then(() => "slow"));
  assert.equal(await Promise.race([slow, inOrder("two", async () => "quick")]), "quick");
});

/** A task's saves settle in turn as `outcomes` says; returns what the page shows and what's saved. */
async function tap(outcomes: boolean[], start = false) {
  let shown = start;
  let saved = start;
  await Promise.allSettled(outcomes.map((works) => {
    const done = !shown;
    return saveTick({
      list: "exam", task: "a", done,
      show: (value) => { shown = value; },
      save: async () => {
        await pause(2);
        if (!works) throw new Error("offline");
        saved = done;
      },
    });
  }));
  return { shown, saved };
}

test("quick taps on one task end up showing what was saved, whichever ones fail", async () => {
  for (const start of [false, true]) {
    for (let bits = 0; bits < 16; bits++) {
      const outcomes = [1, 2, 4, 8].map((bit) => (bits & bit) !== 0);
      const { shown, saved } = await tap(outcomes, start);
      assert.equal(shown, saved, `${start} ${outcomes}`);
    }
  }
});
