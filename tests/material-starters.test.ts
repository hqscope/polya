import assert from "node:assert/strict";
import { test } from "node:test";

import { materialStarters, starterQuestion, type StarterFile } from "../src/lib/material-starters.ts";

const file = (title: string, overrides: Partial<StarterFile> = {}): StarterFile => ({
  id: title, title, status: "ready", content_role: "material", module_name: null, folder_path: null,
  origin: "upload_file", source_kind: "pdf", ...overrides,
});
const labels = (files: StarterFile[], mode: string) => materialStarters(files, mode).map((s) => s.label);
const course = [file("Lecture 8 slides"), file("Lecture 7 slides"), file("Problem Set 3"), file("Midterm 1 practice")];

test("three starters name different kinds of files the student has", () => {
  assert.deepEqual(labels(course, "guided"), [
    "Go over the main ideas in Lecture 8 slides", "Get a first hint on Problem Set 3", "Quiz me on Midterm 1 practice",
  ]);
  assert.deepEqual(labels(course.slice(0, 2), "guided"), [
    "Go over the main ideas in Lecture 8 slides", "Quiz me on Lecture 7 slides",
  ]);
  assert.deepEqual(materialStarters([], "guided"), []);
});

test("practice mode asks the student first instead of summarizing", () => {
  assert.deepEqual(labels(course, "practice"), [
    "Quiz me on Lecture 8 slides", "Get a first hint on Problem Set 3", "Quiz me on Midterm 1 practice",
  ]);
});

test("answer keys, the syllabus and unread files are never offered in any mode", () => {
  const hidden = [
    file("Midterm 1 solutions"), file("Problem Set 3", { content_role: "solution_key" }),
    file("Problem Set 4", { folder_path: "Solutions" }), file("Syllabus", { content_role: "syllabus" }),
    file("Lecture 9 slides", { status: "parsing" }),
  ];
  for (const mode of ["open", "guided", "practice", "review"]) assert.deepEqual(labels(hidden, mode), []);
});

test("a starter's question waits for the student and an unknown one falls back to the main ideas", () => {
  assert.match(starterQuestion("quiz"), /Wait for my attempt/);
  assert.match(starterQuestion("hint"), /one hint/);
  for (const value of [undefined, "answer", ["quiz", "hint"]]) assert.match(starterQuestion(value), /main ideas/);
});

test("opening a file without a chosen start asks a question that fits the file", () => {
  assert.match(starterQuestion(undefined, file("Homework 3"), "guided"), /one hint/);
  assert.match(starterQuestion(undefined, file("Midterm 1 practice"), "guided"), /Wait for my attempt/);
  assert.match(starterQuestion(undefined, file("Lecture 7 slides"), "guided"), /main ideas/);
  assert.match(starterQuestion(undefined, file("Lecture 7 slides"), "practice"), /Wait for my attempt/);
  assert.match(starterQuestion("quiz", file("Homework 3"), "guided"), /Wait for my attempt/);
});
