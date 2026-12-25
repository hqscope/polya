import { test } from "node:test";
import assert from "node:assert/strict";

import { settlesWithin } from "../src/lib/settles-within.ts";

const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

test("says whether work finished in time, and leaves its result alone", async () => {
  assert.equal(await settlesWithin(after(5, "x"), 200), true);
  const slow = after(60, "late");
  assert.equal(await settlesWithin(slow, 10), false);
  assert.equal(await slow, "late");
});

test("work that fails, like a sign-in redirect, counts as finished and still throws for the caller", async () => {
  const failed = Promise.reject(new Error("redirect"));
  assert.equal(await settlesWithin(failed, 200), true);
  await assert.rejects(failed, /redirect/);
});
