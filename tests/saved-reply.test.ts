import assert from "node:assert/strict";
import { test } from "node:test";

import { findSavedReply, FINISHING_MS, replyTo, type SavedReply } from "../src/lib/saved-reply.ts";

const row = (id: string, role: string, content: string): SavedReply => ({ id, role, content, sources: [], blocks: null, meta: null });
const question = row("q1", "user", "What is a buffer?");
const reply = row("a1", "assistant", "It resists a change in pH.");

function clock() {
  let time = 0;
  return { now: () => time, wait: async (ms: number) => { time += ms; } };
}
const turn = { asked: "What is a buffer?", known: new Set<string>(), forMs: FINISHING_MS, signal: new AbortController().signal };

test("an answer finished after the connection dropped is found, through reads that fail offline", async () => {
  const steps = [() => { throw new Error("offline"); }, () => [], () => [question], () => [reply, question]];
  let looks = 0;
  const found = await findSavedReply({ ...turn, ...clock(), look: async () => steps[looks++]!() });
  assert.equal(found?.id, "a1");
  assert.equal(looks, 4);
});

test("only this turn's answer counts", () => {
  assert.equal(replyTo([reply, question], "What is a buffer?", new Set())?.id, "a1");
  assert.equal(replyTo([reply, question], "What is a buffer?", new Set(["a1"])), null, "the same question asked before");
  assert.equal(replyTo([reply, question], "Why?", new Set()), null);
  assert.equal(replyTo([question, reply], "What is a buffer?", new Set()), null);
  assert.equal(replyTo([reply, question], null, new Set())?.id, "a1", "a turn that wasn't a message");
});

test("the search ends when time is up, after one look when asked for one, and at once when stopped", async () => {
  let looks = 0;
  const look = async () => { looks++; return []; };
  assert.equal(await findSavedReply({ ...turn, ...clock(), look }), null);
  assert.equal(looks, 31);
  looks = 0;
  assert.equal(await findSavedReply({ ...turn, ...clock(), look, forMs: 0 }), null);
  assert.equal(looks, 1);
  const stopped = new AbortController();
  stopped.abort();
  assert.equal(await findSavedReply({ ...turn, ...clock(), look, signal: stopped.signal }), null);
  assert.equal(looks, 1);
});
