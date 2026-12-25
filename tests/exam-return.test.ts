import assert from "node:assert/strict";
import { test } from "node:test";

import { examReturn, refitRequest } from "../src/lib/exam-return.ts";

const task = (id: string, text = id, done = false) => ({ id, text, done, topic_id: null });
const day = (date: string, ...items: ReturnType<typeof task>[]) => ({ date, focus: "Bayes", items });
const plan = (...days: ReturnType<typeof day>[]) => ({ note: "", days });
const today = "2026-12-24";
const at = (examDate: string | null, days: ReturnType<typeof day>[] = []) => examReturn({ title: "Final exam", examDate, plan: plan(...days), today });

test("the heading counts calendar days to the exam", () => {
  assert.equal(at("2026-12-27")!.heading, "3 days until Final exam");
  assert.equal(at("2026-12-25")!.heading, "Final exam is tomorrow");
  assert.equal(at("2026-12-24")!.heading, "Final exam is today");
  assert.equal(at(null)!.heading, "Welcome back to Final exam");
  assert.equal(at("2027-01-02")!.heading, "9 days until Final exam");
});

test("a past exam has nothing to come back to", () => {
  assert.equal(at("2026-12-23"), null);
});

test("today keeps its finished tasks, earlier days only what's unfinished", () => {
  const back = at("2026-12-27", [
    day("2026-12-22", task("a"), task("b", "b", true)), day("2026-12-23", task("c")),
    day(today, task("d"), task("e", "e", true)), day("2026-12-25", task("f")),
  ])!;
  assert.deepEqual(back.today.map((t) => t.id), ["d", "e"]);
  assert.deepEqual(back.late.map((t) => t.id), ["a", "c"]);
});

test("a task already moved to today or later isn't also late, and a repeat counts once", () => {
  const back = at("2026-12-27", [
    day("2026-12-21", task("a", "Read section 2.1")), day("2026-12-22", task("b", "Do five problems")),
    day("2026-12-23", task("c", " do five problems ")), day(today, task("d", "Read section 2.1")),
  ])!;
  assert.deepEqual(back.late.map((t) => t.id), ["c"]);
});

test("moving unfinished tasks needs a day left to move them to", () => {
  const late = [day("2026-12-23", task("a"))];
  assert.equal(at("2026-12-25", late)!.canRefit, true);
  assert.equal(at(today, late)!.canRefit, false);
  assert.equal(at("2026-12-25")!.canRefit, false);
});

test("the request names each unfinished task, because the coach only sees the days ahead", () => {
  const text = refitRequest([task("a", "Read section 2.1"), task("b", "Do five problems")]);
  assert.match(text, /- Read section 2\.1\n- Do five problems/);
  const many = refitRequest(Array.from({ length: 40 }, (_, i) => task(String(i), "x".repeat(300))));
  assert.ok(many.length < 8_000);
});

test("no plan yet is told apart from a day with nothing planned", () => {
  assert.equal(examReturn({ title: "Final", examDate: null, plan: null, today })!.hasPlan, false);
  assert.equal(at(null, [day("2026-12-25", task("a"))])!.hasPlan, true);
});
