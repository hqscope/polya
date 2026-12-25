import assert from "node:assert/strict";
import { test } from "node:test";

import { homeStep, nextStep, nextStepLink, refitRequest, soonestByDate, tasksToMove } from "../src/lib/next-step.ts";

const today = "2026-12-24";
const topics = ["Bayes rule", "Expected value"].map((title, position) => ({ id: `t${position}`, position, title }));
const task = (id: string, text = id, done = false) => ({ id, text, done, topic_id: null });
const day = (date: string, ...items: ReturnType<typeof task>[]) => ({ date, focus: "", items });
const tries = (topic_id: string, ...scores: number[]) => scores.map((score, i) => ({
  question_id: `${topic_id}-${i}`, topic_id, score, all_correct: score === 1, created_at: `2026-12-2${i}T00:00:00Z`,
}));
const mock = (status: "building" | "ready" | "in_progress" | "submitted") => ({ id: "m", title: "Mock 1", status });

type Input = Parameters<typeof nextStep>[0];
const step = ({ days, date = "2027-01-08", ...rest }: Partial<Input> & { days?: ReturnType<typeof day>[]; date?: string | null } = {}) =>
  nextStep({
    exam: { exam_date: date, plan: days ? { note: "", days } : null }, today, topics, attempts: [],
    due: { count: 0, first: 0 }, mocks: [], files: [{ status: "ready" }], ...rest,
  });

test("a student with no history starts on the exam's first topic", () => {
  const first = step()!;
  assert.equal(first.title, "Practice Bayes rule");
  assert.equal(first.kind === "topic" && first.topicId, "t0");
  assert.equal(step({ date: null })!.title, "Practice Bayes rule");
});

test("with nothing to practice from, files come first, and files still being read are said to be", () => {
  assert.equal(step({ topics: [], files: [] })!.title, "Add your course files");
  assert.equal(step({ topics: [], files: [{ status: "failed" }] })!.title, "Add your course files");
  assert.equal(step({ topics: [], files: [{ status: "processing" }] })!.title, "Your files are being read");
  assert.equal(step({ topics: [] })!.kind, "topics");
  assert.equal(step({ files: [] })!.kind, "topic", "topics already listed can still be practiced");
});

test("missed questions come before the plan, the plan before a new topic", () => {
  const days = [day(today, task("a", "Read 2.1", true), task("b", "Do five problems"), task("c"))];
  const due = { count: 5, first: 3 };
  assert.equal(step({ days, due })!.title, "Retry 3 questions you missed");
  assert.match(step({ days, due })!.reason, /^5 are ready/);
  assert.equal(step({ due: { count: 1, first: 1 } })!.title, "Retry a question you missed");
  const planned = step({ days })!;
  assert.equal(planned.title, "Do five problems");
  assert.match(planned.reason, /First of 2/);
  assert.equal(step({ days: [day(today, task("a", "a", true)), day("2026-12-25", task("z"))] })!.kind, "topic");
});

test("a mock already started comes before everything", () => {
  assert.equal(step({ mocks: [mock("in_progress")], due: { count: 2, first: 2 } })!.title, "Finish Mock 1");
  assert.equal(step({ mocks: [mock("in_progress")], topics: [], files: [] })!.kind, "mock");
  assert.equal(step({ mocks: [mock("ready")] })!.title, "Take Mock 1");
});

test("a new mock is suggested only when the exam is close, something has been practiced, and none exists", () => {
  const attempts = tries("t0", 1);
  assert.equal(step({ attempts, date: "2026-12-27" })!.kind, "new_mock");
  assert.match(step({ attempts, date: "2026-12-25" })!.reason, /tomorrow/);
  assert.equal(step({ attempts, date: "2026-12-28" })!.kind, "topic");
  assert.equal(step({ attempts, date: today })!.kind, "topic", "too late for one on the day");
  assert.equal(step({ date: "2026-12-26" })!.kind, "topic", "no history yet");
  for (const status of ["submitted", "building"] as const) {
    assert.equal(step({ attempts, date: "2026-12-26", mocks: [mock(status)] })!.kind, "topic");
  }
});

test("once every topic has been tried, the weakest comes up with its real score", () => {
  const weak = step({ attempts: [...tries("t0", 1, 1), ...tries("t1", 0, 0.5)] })!;
  assert.equal(weak.title, "Practice Expected value");
  assert.match(weak.reason, /25%, the lowest/);
  assert.equal(step({ topics: topics.slice(0, 1), attempts: tries("t0", 0, 0.5) })!.reason, "Your recent score here is 25%.");
  const early = step({ attempts: [...tries("t0", 1), ...tries("t1", 1, 1, 1)] })!;
  assert.equal(early.title, "Practice Bayes rule");
  assert.doesNotMatch(early.reason, /%/);
  assert.equal(step({ attempts: [...tries("t0", 1, 1, 1), ...tries("t1", 1, 1, 1)] })!.kind, "mixed");
});

test("a past exam asks for nothing", () => {
  assert.equal(step({ date: "2026-12-23", due: { count: 3, first: 3 } }), null);
});

test("earlier tasks can move only while there's a day left, and a task already planned again isn't late", () => {
  const plan = { note: "", days: [
    day("2026-12-22", task("a", "Read 2.1"), task("b", "b", true)), day("2026-12-23", task("c")), day("2026-12-25", task("d", " read 2.1 ")),
  ] };
  const late = (exam_date: string | null) => tasksToMove({ exam_date, plan }, today).map(({ id }) => id);
  assert.deepEqual(late("2026-12-25"), ["c"]);
  assert.deepEqual(late(null), ["c"]);
  assert.deepEqual(late(today), []);
});

test("the request names each unfinished task and stays short enough to send", () => {
  assert.match(refitRequest([task("a", "Read section 2.1"), task("b", "Do five problems")]), /- Read section 2\.1\n- Do five problems/);
  assert.ok(refitRequest(Array.from({ length: 40 }, (_, i) => task(String(i), "x".repeat(300)))).length < 8_000);
});

test("from the Study page, a step opens on the thing it names", () => {
  const link = (found: ReturnType<typeof step>) => nextStepLink("c", "e", found!);
  assert.deepEqual(link(step()), { href: "/app/courses/c/study/e?practice=t0", label: "Start" });
  assert.equal(link(step({ due: { count: 1, first: 1 } })).href, "/app/courses/c/study/e?review=due");
  assert.equal(link(step({ mocks: [mock("in_progress")] })).href, "/app/courses/c/study/e/mock/m");
  assert.equal(link(step({ topics: [], files: [] })).href, "/app/courses/c/materials");
  assert.deepEqual(link(step({ days: [day(today, task("a"))] })), { href: "/app/courses/c/study/e", label: "Open exam" });
});

test("wherever the student is, the Study page picks their soonest exam that isn't over", () => {
  const exams = [["later", "2027-01-08"], ["undated", null], ["b", "2026-12-24"], ["a", "2026-12-24"]]
    .map(([id, exam_date]) => ({ id: id!, exam_date: exam_date! }));
  const pick = (list: typeof exams) =>
    soonestByDate(list, { earliest: "2026-12-24", latest: "2026-12-26" }).map(({ today, exam }) => `${today.slice(8)} ${exam.id}`);
  assert.deepEqual(pick(exams), ["24 b", "25 later", "26 later"], "two finals on one day don't hide the next one");
  assert.deepEqual(pick(exams.slice(1, 2)), ["24 undated", "25 undated", "26 undated"]);
  assert.deepEqual(pick(exams.slice(2)), ["24 b"]);
  assert.deepEqual(pick([]), []);
});

test("home opens the soonest exam's next question, unless Today already lists that exam", () => {
  const exams = [
    { id: "later", course_id: "c", exam_date: "2027-01-20", plan: null },
    { id: "soon", course_id: "c", exam_date: "2026-12-28", plan: null },
    { id: "open", course_id: "c", exam_date: null, plan: null },
  ];
  const inExam = <T,>(id: string, rows: T[]) => rows.map((row) => ({ ...row, exam_id: id }));
  const input = { exams, topics: [...inExam("later", topics), ...inExam("soon", topics)], attempts: [], mocks: [], rows: [] };
  const dates = { earliest: today, latest: "2026-12-29" };
  const steps = homeStep(input, dates);
  assert.deepEqual(steps[today], { examId: "soon", title: "Practice Bayes rule", href: "/app/courses/c/study/soon?practice=t0" });
  assert.equal(steps["2026-12-29"]!.examId, "later", "the day after the exam, the next one is up");
  const only = (more: object) => homeStep({ ...input, ...more }, { earliest: today, latest: today });
  assert.deepEqual(only({ rows: [{ examId: "soon", due: 2, first: 2 }] }), {});
  const plan = { note: "", days: [day(today, task("a"))] };
  assert.deepEqual(only({ exams: [{ ...exams[1]!, plan }] }), {});
  assert.deepEqual(only({ topics: [] }), {}, "an exam with no topics opens as it is");
  assert.deepEqual(only({ exams: [exams[2]!], topics: inExam("open", topics) }), {}, "home lists dated exams only");
  assert.equal(only({ mocks: inExam("soon", [mock("in_progress")]) })[today]!.href, "/app/courses/c/study/soon/mock/m");
});
