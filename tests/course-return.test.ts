import test from "node:test";
import assert from "node:assert/strict";
import {
  changeCoursePin, coursePinKey, courseShortcuts, visiblePins, type CourseActivity,
} from "../src/lib/course-return.ts";

const id = (n: number) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const me = id(1);
const other = id(2);
const courses = [{ id: id(3) }, { id: id(4) }];
const now = new Date(2026, 11, 24, 23, 55);
function course(index: number, minutes = 10): CourseActivity {
  const base = { course_id: id(index), user_id: me };
  return {
    id: base.course_id, user_id: me,
    polya_conversations: [{
      ...base, id: id(index + 10), title: "   Last  question   ", exam_id: null,
      last_message_at: new Date(now.getTime() - minutes * 60_000).toISOString(),
    }],
    polya_exams: [{ ...base, id: id(index + 20), title: "Final", exam_date: "2026-12-25" }],
  };
}
const shortcuts = (...rows: CourseActivity[]) => courseShortcuts(rows, me, courses, "2026-12-24", now);

test("continue the latest answered thread across courses, preserving its course and exact ID", () => {
  const work = shortcuts(course(3, 25), course(4, 4), course(5, 1));
  assert.deepEqual(work.recent, {
    href: `/app/courses/${id(4)}?c=${id(14)}`, title: "Last question", when: "4 min ago", courseId: id(4),
  });
});

test("missing, mismatched or unowned relationships do not create shortcuts", () => {
  const root = course(3);
  const thread = root.polya_conversations![0];
  const exam = root.polya_exams![0];
  assert.deepEqual(shortcuts(
    { ...course(3), user_id: other },
    course(75),
    { id: id(4), user_id: me },
    { ...root, polya_conversations: [
      { ...thread, user_id: other }, { ...thread, course_id: id(4) }, { ...thread, id: "../../other" },
      { ...thread, exam_id: exam.id }, { ...thread, last_message_at: null }, { ...thread, last_message_at: "bad" },
    ], polya_exams: [
      { ...exam, user_id: other }, { ...exam, course_id: id(4) }, { ...exam, id: "%2F" },
    ] },
  ), { recent: null, exams: [] });
});

test("the next two exams follow the student's calendar day across year and timezone boundaries", () => {
  const row = course(3);
  const exam = row.polya_exams![0];
  const sorted = shortcuts(
    { ...row, polya_exams: [
      { ...exam, exam_date: null }, { ...exam, exam_date: "2026-12-23" },
      { ...exam, exam_date: "2026-12-32" }, { ...exam, exam_date: "2027-01-03" },
      { ...exam, exam_date: "2026-12-24" },
    ] }, course(4),
  ).exams;
  assert.deepEqual(sorted.map((item) => [item.when, item.href]), [
    ["Today", `/app/courses/${id(3)}/study/${id(23)}`],
    ["Tomorrow", `/app/courses/${id(4)}/study/${id(24)}`],
  ]);
});

test("only unique owned course IDs survive damaged or outdated pin storage", () => {
  assert.equal(coursePinKey(null), null);
  assert.equal(coursePinKey("invalid"), null);
  assert.notEqual(coursePinKey(me), coursePinKey(other));
  for (const raw of [null, "{", "null", "true", "{}"]) assert.deepEqual(visiblePins(raw, courses), []);
  assert.deepEqual(visiblePins(JSON.stringify([id(5), {}, id(4), id(4), id(3)]), courses), [id(4), id(3)]);
});

test("pin updates merge cross-tab changes and drop the key on final unpin", () => {
  const saved = new Map<string, string>();
  const store = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => { saved.set(k, v); },
    removeItem: (k: string) => { saved.delete(k); },
  };
  const key = coursePinKey(me)!;
  assert.equal(changeCoursePin(store, key, courses, id(9), true), false);
  assert.equal(saved.size, 0);
  saved.set(key, JSON.stringify([id(5), id(4)]));
  assert.equal(changeCoursePin(store, key, courses, id(3), true), true);
  assert.equal(store.getItem(key), JSON.stringify([id(3), id(4)]));
  changeCoursePin(store, key, courses, id(3), false);
  assert.equal(store.getItem(key), JSON.stringify([id(4)]));
  changeCoursePin(store, key, courses, id(4), false);
  assert.equal(saved.size, 0);
});
