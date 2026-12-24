import { test } from "node:test";
import assert from "node:assert/strict";

import { studyCalendar, studyEvents, type CalendarExam } from "../src/lib/study-calendar.ts";

const today = "2028-02-29";
const exam = { id: "e1", title: "Midterm 2", exam_date: "2028-03-04" };
const base = {
  courseId: "course",
  origin: "https://askpolya.com",
  now: new Date("2028-02-29T23:59:45.123Z"),
  includeTasks: false,
};
const day = (date: string, done = false) => ({
  date, focus: "Exam", items: [
    { id: "1", topic_id: null, done, text: "Try the practice set." },
    { id: "2", topic_id: null, done: true, text: "Already complete" },
  ],
});
const planned: CalendarExam = {
  ...exam,
  plan: { days: [day("2028-03-01", true), day("2028-02-28"), day("2028-03-04"), day(today)], note: "Private" },
};

test("the calendar includes today's unfinished work, excludes past and complete tasks, and keeps the exam separate", () => {
  const events = studyEvents([planned], today);
  assert.deepEqual(events.map((e) => [e.date, e.tasks]), [
    [today, ["Try the practice set."]],
    ["2028-03-04", []],
    ["2028-03-04", ["Try the practice set."]],
  ]);
  const calendar = studyCalendar({ ...base, events });
  assert.equal((calendar.match(/BEGIN:VEVENT/g) ?? []).length, 3);
  assert.match(calendar, /DTSTAMP:20280229T235945Z\r\nDTSTART;VALUE=DATE:20280229\r\nDURATION:P1D/);
  assert.match(calendar, /CLASS:PRIVATE\r\nTRANSP:TRANSPARENT/);
  assert.match(calendar, /URL:https:\/\/askpolya\.com\/app\/courses\/course\/study\/e1/);
  assert.doesNotMatch(calendar, /Private|Already complete|Try the practice set/);
  const detailed = studyCalendar({ ...base, events, includeTasks: true });
  assert.match(detailed, /DESCRIPTION:• Try the practice set\./);
  assert.doesNotMatch(detailed, /Private|Already complete/);
  assert.equal(new Set(calendar.match(/^UID:.+$/gm)).size, 3);
  assert.deepEqual(calendar.match(/^UID:.+$/gm), detailed.match(/^UID:.+$/gm));
});

test("invalid, undated and past exams aren't exported", () => {
  const exams = [null, "2027-02-29", "2028-02-30", "2028-02-28", "2029-10-00", "2029-04-01\r\nATTACH:bad"];
  assert.deepEqual(studyEvents(exams.map((exam_date) => ({ ...exam, exam_date })), today), []);
  assert.equal(studyEvents([{ ...exam, exam_date: today }], today).length, 1);
});

test("calendar text cannot inject a new property, and folded lines preserve long non-English titles", () => {
  const title = "🌿期末試験".repeat(9) + ", part 1; C:\\math\r\nBEGIN:VALARM\nATTACH:file";
  const calendar = studyCalendar({ ...base, events: studyEvents([{ ...exam, title }], today) });
  for (const line of calendar.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, "each physical line fits");
  const unfolded = calendar.replaceAll("\r\n ", "");
  assert.ok(unfolded.includes("SUMMARY:" + "🌿期末試験".repeat(9) + "\\, part 1\\; C:\\\\math\\nBEGIN:VALARM\\nATTACH:file"));
  assert.doesNotMatch(calendar, /^(BEGIN:VALARM|ATTACH:)/m);
  assert.ok(calendar.endsWith("END:VCALENDAR\r\n"));
});
