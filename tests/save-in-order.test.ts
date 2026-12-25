import { test } from "node:test";
import assert from "node:assert/strict";

import { saveInOrder } from "../src/lib/save-in-order.ts";

test("a slow save can't land after a newer one", async () => {
  const stored: string[] = [];
  const { save, saved } = saveInOrder<string>("open", async (mode: string) => {
    await new Promise((resolve) => setTimeout(resolve, mode === "guided" ? 20 : 1));
    stored.push(mode);
    return true;
  });
  assert.deepEqual(await Promise.all([save("guided"), save("practice")]), [null, true]);
  assert.equal(stored.at(-1), "practice");
  assert.equal(saved(), "practice");
});

test("only the newest waiting save is sent, and a failure doesn't block the next", async () => {
  const sent: number[] = [];
  const { save, saved } = saveInOrder<number>(0, async (n: number) => {
    await Promise.resolve();
    sent.push(n);
    if (n === 1) throw new Error("offline");
    return true;
  });
  const first = save(1);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(await Promise.all([first, save(2), save(3)]), [null, null, true]);
  assert.deepEqual(sent, [1, 3]);
  assert.equal(await save(1), false);
  assert.equal(saved(), 3);
  assert.equal(await save(4), true);
});
