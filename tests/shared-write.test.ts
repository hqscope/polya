import assert from "node:assert/strict";
import { test } from "node:test";

import { questionsUnderWay, shareWrites, writeAhead, type WriteListener, type WriteMark } from "../src/lib/shared-write.ts";

const listener = () => {
  const seen: string[] = [];
  return { seen, onStage: (stage: string) => void seen.push(stage), onQuestion: (id: string) => void seen.push(id), wanted: () => true };
};

test("a second student view joins the write that's running instead of starting another", async () => {
  const share = shareWrites<string>();
  let to!: WriteListener<string>;
  let finish!: () => void;
  let writes = 0;
  const write = (out: WriteListener<string>) => {
    writes++;
    to = out;
    return new Promise<void>((resolve) => { finish = resolve; });
  };
  const [a, b] = [listener(), listener()];
  const first = share("exam:t1", a, write);
  to.onStage("checking");
  const second = share("exam:t1", b, write);
  to.onQuestion("q1");
  finish();
  await Promise.all([first, second]);
  assert.equal(writes, 1);
  assert.deepEqual(a.seen, ["checking", "q1"]);
  assert.deepEqual(b.seen, ["checking", "q1"]);

  void share("exam:t1", a, write);
  assert.equal(writes, 2, "a finished write doesn't block the next one");
});

test("a failed write reaches everyone waiting and can be tried again", async () => {
  const share = shareWrites<string>();
  const fail = () => Promise.reject(new Error("busy"));
  const both = [share("k", listener(), fail), share("k", listener(), fail)];
  for (const each of both) await assert.rejects(each, /busy/);
  await share("k", listener(), async () => {});
});

const topics = [{ id: "t1", position: 0 }];
const question = (id: string) => ({ id, topic_id: "t1", status: "active", created_at: "2026-12-25T00:00:00Z" });
const ahead = (over: Partial<Parameters<typeof writeAhead>[0]>) => writeAhead({
  topics, questions: [question("q1"), question("q2")], attempts: [], now: Date.parse("2026-12-25T01:00:00Z"),
  topicId: null, skip: new Set(["q1"]), currentId: "q2", answered: 2, ...over,
});

test("the next set is written while the student works on the last question ready", () => {
  assert.equal(ahead({}), "t1");
  assert.equal(ahead({ skip: new Set(), currentId: "q1" }), null, "another question is still waiting");
});

test("nothing is written ahead during the first set, or once the last question is answered", () => {
  assert.equal(ahead({ answered: 0 }), null);
  assert.equal(ahead({ answered: 1 }), null);
  assert.equal(ahead({ currentId: null }), null);
});

test("a write is wanted only while someone who asked for it is still practicing", async () => {
  const share = shareWrites<string>();
  const here = [true, true];
  let to!: WriteListener<string>;
  let finish!: () => void;
  const write = (out: WriteListener<string>) => {
    to = out;
    return new Promise<void>((resolve) => { finish = resolve; });
  };
  const both = here.map((_, i) => share("k", { ...listener(), wanted: () => here[i]! }, write));
  here[0] = false;
  assert.equal(to.wanted(), true);
  here[1] = false;
  assert.equal(to.wanted(), false);
  finish();
  await Promise.all(both);
});

/** A write marked at 0; `marks` and `saved` are what each look sees, the last repeating. */
const underWay = async (marks: (WriteMark | null)[], saved: string[][], from = 0) => {
  let clock = from;
  let looks = 0;
  const at = <T,>(list: T[], i: number) => list[Math.min(i, list.length - 1)]!;
  const found = await questionsUnderWay({
    mark: () => at(marks, looks), look: async () => at(saved, looks++),
    now: () => clock, sleep: async (ms) => { clock += ms; },
  });
  return { found, looks };
};
const running = { startedAt: 0, done: false };
const done = { startedAt: 0, done: true };

test("after a reload or in a second tab, a write under way is waited for instead of paid for again", async () => {
  assert.deepEqual(await underWay([running], [[], [], ["q1"]]), { found: ["q1"], looks: 3 });
  assert.deepEqual(await underWay([running, done], [[], ["q1"]]), { found: ["q1"], looks: 2 });
  assert.deepEqual(await underWay([done], [["q2"]]), { found: ["q2"], looks: 1 }, "one that just finished is looked at once");
});

test("nobody waits for a write that ended with nothing, or that's too old to be running", async () => {
  assert.deepEqual(await underWay([running, done], [[]]), { found: [], looks: 2 });
  assert.deepEqual(await underWay([null], [["q1"]]), { found: [], looks: 0 });
  assert.deepEqual(await underWay([running], [["q1"]], 200_000), { found: [], looks: 0 });
  assert.ok((await underWay([running], [[]])).looks < 40, "it gives up once the server must have stopped");
});
