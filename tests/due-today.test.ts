import assert from "node:assert/strict";
import { test } from "node:test";

import { datesOnEarth, dueToday, upcomingExams, type DueExam } from "../src/lib/due-today.ts";
import { reservedQuestions } from "../src/lib/review-queue.ts";
import type { QuestionRow } from "../src/lib/study.ts";
import { RETRY_AFTER_MS } from "../supabase/functions/_shared/study-progress.ts";

const now = Date.parse("2026-12-24T18:00:00Z");
const day = RETRY_AFTER_MS;
const exam = (id: string, exam_date: string | null = "2027-01-08", course_id = "course-" + id): DueExam =>
  ({ id, course_id, title: "Exam " + id, exam_date });
const topic = (exam_id: string) => ({ id: "topic-" + exam_id, title: "Vectors", exam_id });
const question = (id: string, exam_id: string): QuestionRow & { exam_id: string } => ({
  id, exam_id, topic_id: "topic-" + exam_id, stem: "Compute this.", sources: [], status: "active", created_at: "",
  parts: [{ kind: "numeric", prompt: "What is 2 + 2?" }],
});
const attempt = (question_id: string, exam_id: string, age: number, score = 0) => ({
  question_id, exam_id, topic_id: "topic-" + exam_id, score, all_correct: score === 1,
  created_at: new Date(now - age).toISOString(),
});

test("due questions are counted per exam, soonest exam first, with a link straight into them", () => {
  const rows = dueToday({
    exams: [exam("none", null), exam("late", "2027-02-01"), exam("soon", "2026-12-28")],
    topics: ["none", "late", "soon"].map(topic),
    questions: [question("a", "none"), question("b", "late"), ...["c", "d", "e", "f"].map((id) => question(id, "soon"))],
    attempts: [attempt("a", "none", day), attempt("b", "late", 3 * day),
      ...["c", "d", "e", "f"].map((id) => attempt(id, "soon", 2 * day))],
    mocks: [], now,
  });
  assert.deepEqual(rows.map(({ examId, due, first }) => [examId, due, first]), [["soon", 4, 3], ["late", 1, 1], ["none", 1, 1]]);
  assert.equal(rows[0].href, "/app/courses/course-soon/study/soon?review=due");
});

test("nothing shows when every miss is too recent or already corrected", () => {
  const rows = dueToday({
    exams: [exam("x")], topics: [topic("x")], questions: [question("a", "x"), question("b", "x")],
    attempts: [attempt("a", "x", day - 1), attempt("b", "x", 3 * day), attempt("b", "x", 2 * day, 1)],
    mocks: [], now,
  });
  assert.deepEqual(rows, []);
});

test("questions held for an unfinished mock stay hidden, and one being written hides that exam only", () => {
  const rows = dueToday({
    exams: [exam("x"), exam("y")], topics: [topic("x"), topic("y")],
    questions: [question("a", "x"), question("b", "x"), question("c", "y")],
    attempts: [attempt("a", "x", day), attempt("b", "x", day), attempt("c", "y", day)],
    mocks: [
      { exam_id: "x", status: "ready", question_ids: ["a"] },
      { exam_id: "y", status: "building", question_ids: [] },
    ], now,
  });
  assert.deepEqual(rows.map(({ examId, due }) => [examId, due]), [["x", 1]]);
});

test("an exam counts as past by the student's own calendar date", () => {
  const exams = [exam("yesterday", "2026-12-23"), exam("today", "2026-12-24"), exam("open", null)];
  const ids = (today: string) => upcomingExams(exams, today).map((row) => row.id);
  assert.deepEqual(ids("2026-12-23"), ["yesterday", "today", "open"]);
  assert.deepEqual(ids("2026-12-24"), ["today", "open"]);
  assert.deepEqual(ids("2026-12-25"), ["open"]);
});

test("before the student's date is known, the range covers every time zone", () => {
  assert.deepEqual(datesOnEarth(Date.parse("2026-12-24T05:00:00Z")), { earliest: "2026-12-23", latest: "2026-12-24" });
  assert.deepEqual(datesOnEarth(Date.parse("2026-12-24T18:00:00Z")), { earliest: "2026-12-24", latest: "2026-12-25" });
});

test("a finished mock releases its questions", () => {
  assert.deepEqual(reservedQuestions([{ status: "submitted", question_ids: ["a"] }, { status: "in_progress", question_ids: ["b"] }]),
    { ids: new Set(["b"]), known: true });
  assert.equal(reservedQuestions([{ status: "ready", question_ids: [] }]).known, false);
});
