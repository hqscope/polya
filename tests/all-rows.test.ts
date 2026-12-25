import assert from "node:assert/strict";
import { test } from "node:test";

import { allRows } from "../src/lib/all-rows.ts";

/** Stands in for the database, which never returns more than 1,000 rows at once. */
const table = (size: number, asked: number[] = []) => async (from: number, to: number) => {
  asked.push(from);
  const rows = Array.from({ length: size }, (_, i) => i);
  return { data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null };
};

test("a course with more files than one request returns keeps its newest ones", async () => {
  const { data } = await allRows<number>(table(1500));
  assert.equal(data?.length, 1500);
  assert.equal(data?.at(-1), 1499);
});

test("a short list takes one request, and an empty one is empty", async () => {
  const asked: number[] = [];
  assert.equal((await allRows<number>(table(12, asked))).data?.length, 12);
  assert.deepEqual(asked, [0]);
  assert.deepEqual(await allRows(table(0)), { data: [], error: null });
});

test("a page that can't be read fails the whole list instead of cutting it short", async () => {
  const result = await allRows(async (from) => from ? { data: null, error: { message: "gone" } } : table(1500)(0, 999));
  assert.deepEqual(result, { data: null, error: { message: "gone" } });
});
