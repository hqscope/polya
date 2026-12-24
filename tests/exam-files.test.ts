import assert from "node:assert/strict";
import { test } from "node:test";

import {
  choicesSaved, chosenExamFiles, examFileOptions, findExamFiles, setExamFileKind,
} from "../src/lib/exam-files.ts";
import type { CourseFile, ExamFileMark } from "../src/lib/study.ts";

const ready = (id: string, title: string): CourseFile => ({ id, title, status: "ready" });
const sheet: ExamFileMark = { source_id: "sheet", kind: "formula_sheet" };
const past: ExamFileMark = { source_id: "past", kind: "past_exam" };
const files = [
  ready("notes", "Week 2 notes.pdf"),
  ready("past", "fa25_mt02_sol.pdf"),
  ready("sheet", "Quiz3-formulas.pdf"),
  ready("another", "Résumé.pdf"),
];

test("file names are suggestions and never implicit marks", () => {
  const options = examFileOptions(files);
  assert.deepEqual(options.map(({ id, suggestion }) => [id, suggestion]), [
    ["past", "past_exam"], ["sheet", "formula_sheet"], ["notes", null], ["another", null],
  ]);
  assert.deepEqual(chosenExamFiles(options, []), []);
  assert.equal(files[0].id, "notes");
});

test("unready, already marked and duplicate files stay out of the picker", () => {
  const options = examFileOptions([
    ...files, ...files, ready("empty", "  "), { ...ready("failed", "Final"), status: "failed" },
    { ...ready("reading", "Midterm"), status: "processing" },
  ], [past, sheet]);
  assert.deepEqual(options.map(({ id }) => id), ["notes", "another", "empty"]);
  assert.equal(options.at(-1)?.title, "Untitled file");
});

test("search understands course abbreviations, accents and complete term numbers", () => {
  const options = examFileOptions([...files, ready("other", "Midterm 20")]);
  assert.deepEqual(findExamFiles(options, "midterm 2").map(({ id }) => id), ["past"]);
  assert.deepEqual(findExamFiles(options, "mt20").map(({ id }) => id), ["other"]);
  assert.deepEqual(findExamFiles(options, "resume").map(({ id }) => id), ["another"]);
  assert.deepEqual(findExamFiles(options, "   "), options);
  assert.deepEqual(findExamFiles(options, "absent"), []);
});

test("choosing a different role replaces exactly one mark and Skip removes it", () => {
  const choices = [sheet, past];
  const updated = setExamFileKind(choices, "past", "formula_sheet");
  assert.deepEqual(updated, [sheet, { source_id: "past", kind: "formula_sheet" }]);
  assert.deepEqual(setExamFileKind(updated, "past", ""), [sheet]);
  assert.deepEqual(setExamFileKind([], "past", "other"), []);
  assert.deepEqual(choices, [sheet, past]);
});

test("a course refresh cannot submit unavailable, duplicate or already saved choices", () => {
  const options = examFileOptions([files[2], { ...files[1], status: "failed" }]);
  assert.deepEqual(chosenExamFiles(options, [past, sheet, sheet, { source_id: "gone", kind: "formula_sheet" }]), [sheet]);
  assert.deepEqual(chosenExamFiles(examFileOptions(files, [past]), [past]), []);
  assert.deepEqual(chosenExamFiles(examFileOptions([ready("other", "Final")]), [past, sheet]), []);
});

test("review checks exact source and role against the returned exam, even after a retry", () => {
  assert.equal(choicesSaved([sheet, past], [past]), true);
  assert.equal(choicesSaved([sheet, past], [past, sheet]), true);
  assert.equal(choicesSaved([sheet], [past]), false);
  assert.equal(choicesSaved([{ ...past, kind: "formula_sheet" }], [past]), false);
});

test("selections span hidden search results and distinct files with the same name", () => {
  const options = examFileOptions(Array.from({ length: 510 }, (_, index) => ready(String(index), index % 2 ? "Quiz" : "Lecture")));
  const choices = setExamFileKind(setExamFileKind([], "1", "past_exam"), "509", "formula_sheet");
  assert.equal(findExamFiles(options, "lecture").length, 255);
  assert.deepEqual(chosenExamFiles(options, choices), choices);
});
