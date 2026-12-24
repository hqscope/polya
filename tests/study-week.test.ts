import test from "node:test";
import assert from "node:assert/strict";
import type { OwnedExam } from "../src/lib/course-return.ts";
import { studyWeek, weekDays } from "../src/lib/study-week.ts";

const id = (n: number) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const me = id(1);
const courses = [{ id: id(10), name: "Statistics" }, { id: id(11), name: "Spanish" }];
const now = new Date(2026, 11, 30, 23, 59);
const exam: OwnedExam = { id: id(20), user_id: me, course_id: id(10), title: "Final", exam_date: "2027-01-01" };
const task = (text: string, done = false) => ({ id: text, text, done, topic_id: null });
const day = (date: string, ...items: ReturnType<typeof task>[]) => ({ date, focus: "Review", items });
const week = (...exams: OwnedExam[]) => studyWeek(exams, me, courses, now);

test("seven local days cross midnight, New Year and both daylight saving transitions", () => {
  assert.deepEqual(weekDays(now).map((d) => d.date), [
    "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05",
  ]);
  assert.deepEqual(weekDays(new Date(2026, 2, 7, 23, 59)).map((d) => d.date), [
    "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13",
  ]);
  assert.deepEqual(weekDays(new Date(2026, 9, 31, 0, 1)).map((d) => d.date), [
    "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06",
  ]);
});

test("unfinished work from multiple courses links to the right exams, even beyond this week", () => {
  const days = week(
    { ...exam, plan: { days: [
      day("2026-12-29", task("Yesterday")), day("2026-12-30", task("Done", true), task("  "), task(" Draw an axis ")),
      day("2027-01-01", task("Sketch a histogram")), day("2027-01-02", task("After the exam")),
    ] } },
    { ...exam, id: id(21), course_id: id(11), exam_date: "2027-01-11", title: "Oral", plan: { days: [
      day("2026-12-30", task("Practice greetings"), task("Review verbs")),
      day("2027-01-05", task("Read the script")), day("2027-01-06", task("Next week")),
    ] } },
  );
  assert.deepEqual(days.map((d) => [d.tasks, d.exams]), [[3, 0], [0, 0], [1, 1], [0, 0], [0, 0], [0, 0], [1, 0]]);
  assert.deepEqual(days[0].entries.map((e) => [e.course, e.title, e.href, e.tasks]), [
    ["Statistics", "Final", `/app/courses/${id(10)}/study/${id(20)}`, ["Draw an axis"]],
    ["Spanish", "Oral", `/app/courses/${id(11)}/study/${id(21)}`, ["Practice greetings", "Review verbs"]],
  ]);
  assert.equal(days[2].entries.length, 1);
  assert.equal(days[2].entries[0].examToday, true);
});

test("damaged plans, missing plans or fully checked tasks never manufacture work", () => {
  const days = week(
    exam, exam,
    { ...exam, id: id(21), title: null, plan: { days: [{}] } },
    { ...exam, id: id(22), exam_date: "2026-12-30", plan: { days: [day("2026-12-30", task("Already done", true))] } },
  );
  assert.deepEqual(days.flatMap((d) => d.entries.map((e) => [e.title, e.tasks])), [
    ["Final", []], ["Final", []], ["Exam", []],
  ]);
  assert.equal(days[2].exams, 2);
});

test("ignore unowned, hidden, invalid, undated and past exams along with their tasks", () => {
  const row = { ...exam, plan: { days: [day("2026-12-30", task("Private"))] } };
  const days = week(
    { ...row, user_id: id(99) }, { ...row, course_id: id(12) }, { ...row, id: "../me" },
    { ...row, exam_date: null }, { ...row, exam_date: "2026-12-29" }, { ...row, exam_date: "2027-02-30" },
  );
  assert.deepEqual(days.flatMap((d) => d.entries), []);
});
