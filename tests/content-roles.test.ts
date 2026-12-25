import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyContentRole,
  isAnswerKeyLike,
} from "../supabase/functions/_shared/content-roles.ts";

test("isAnswerKeyLike flags solution/answer-key material", () => {
  assert.ok(isAnswerKeyLike({ title: "Problem Set 3 Answer Key" }));
  assert.ok(isAnswerKeyLike({ title: "ps3_solutions.pdf" }));
  assert.ok(isAnswerKeyLike({ folderPath: "Exams > Solutions" }));
  assert.ok(isAnswerKeyLike({ title: "su26_final_sols" }));
  assert.ok(isAnswerKeyLike({ title: "hw3 sols" }));
  assert.ok(isAnswerKeyLike({ title: "fa25_mt2_sol" }));
  assert.ok(isAnswerKeyLike({ title: "soln-section9" }));
  assert.ok(isAnswerKeyLike({ title: "F26_Stat_134_midterm-practice1-brief-soln" }));
  assert.ok(isAnswerKeyLike({ title: "hw2_solns" }));
  assert.ok(!isAnswerKeyLike({ title: "Solstice reading" }));
  assert.ok(!isAnswerKeyLike({ title: "Lecture 7 — Cellular Respiration" }));
});

test("classifyContentRole maps origin and answer-keys to roles", () => {
  assert.equal(classifyContentRole({ origin: "canvas_syllabus" }), "syllabus");
  assert.equal(classifyContentRole({ origin: "canvas_assignment" }), "assignment");
  assert.equal(
    classifyContentRole({ origin: "canvas_file", title: "Midterm Solutions" }),
    "solution_key",
  );
  assert.equal(
    classifyContentRole({ origin: "canvas_file", title: "Week 2 Reading" }),
    "material",
  );
});

const TITLES: Array<[string, boolean]> = [
  // Answers to something.
  ...[
    "PS4 Solutions", "PS4Solutions.pdf", "ps4sol.pdf", "ps4-ans.pdf", "hw3.sol", "hw3.soln.pdf", "HW3_key.pdf", "HW3-KEY", "HWSolutions",
    "Midterm Key", "Midterm 1 key (red).pdf", "Midterm 2 Form B Key", "midtermkey.pdf", "Exam 1 Answer Key", "answerkey_quiz2.pdf", "Key for Quiz 3", "Key.pdf",
    "Chapter 12 Solutions", "Chapter 12 - Solutions.pdf", "Ch12_solutions.pdf", "Chapter 12: Solutions to Exercises", "Chapter 5 key",
    "Lecture 7 solutions", "Week 3: Solutions", "Unit 4 Solutions", "Solutions", "solutions-1.pdf", "Student Solutions Manual",
    "Worked Solutions Fall 2024", "Series Solutions.pdf", "Titration solutions.pdf", "Titration key.pdf", "Practice Final w/ solutions",
    "Buffer Solutions Solutions.pdf", "Buffer Solutions answers", "Solutions and Colligative Properties Worksheet Key",
    "Lab 5 Buffer Solutions", "Homework 6 Aqueous Solutions", "Marking Scheme Paper 2", "Short Answer Key", "Solutions and Explanations",
    "Midterm 1 (Solutions) (1).pdf", "fa25mt2sol", "Practice\u00a0Midterm\u00a0Solutions",
  ].map((title): [string, boolean] => [title, true]),
  // Course material that happens to use the word.
  ...[
    "Chapter 12: Solutions", "Chapter 12_ Solutions.pdf", "Ch. 13: Solutions (slides)", "Solutions and Colligative Properties", "Chapter 11 - Solutions and Their Properties.pdf",
    "Properties of Solutions", "11.1 Types of Solutions", "Aqueous Solutions", "Buffer Solutions.pptx", "Lecture 14: Buffer Solutions", "Reactions in Aqueous Solution",
    "Acids and Bases in Solution", "Solution Stoichiometry", "Solid Solutions and Phase Diagrams", "Series Solutions of Differential Equations", "Series Solutions Near Ordinary Points",
    "Existence and Uniqueness of Solutions", "Numerical Solutions of ODEs", "General Solutions", "Solutions of Linear Equations",
    "Key Concepts", "Exam 1 Key Terms", "Chapter 3 Key Equations", "The key role of enzymes", "Public Key Cryptography", "Homework 3 Public Key Encryption", "Primary and Foreign Keys", "Hash Functions and Keys",
    "Lecture 3.key", "Short Answer Questions", "Sol-gel processing", "Resolution limits", "Dissolution kinetics", "High-Resolution Imaging", "Solving ODEs", "Keynote slides", "Turkey and the Balkans", "Solstice reading",
  ].map((title): [string, boolean] => [title, false]),
];

for (const [title, key] of TITLES) {
  test(`"${title}" ${key ? "is an answer key" : "is course material"}`, () => {
    assert.equal(isAnswerKeyLike({ title }), key);
  });
}

test("where a file sits counts too", () => {
  const cases: Array<[Parameters<typeof isAnswerKeyLike>[0], boolean]> = [
    [{ title: "week4.pdf", folderPath: "Files/Homework/Solutions" }, true],
    [{ title: "week4.pdf", moduleName: "Midterm Keys" }, true],
    [{ title: "week4.pdf", moduleName: "Chapter 12 Solutions" }, true],
    [{ title: "Slides.pdf", moduleName: "Chapter 12: Solutions" }, false],
    [{ title: "Homework 12.pdf", moduleName: "Unit 5: Solutions and Colligative Properties" }, false],
    // These could be either, so they stay closed.
    [{ title: "Homework 12.pdf", moduleName: "Chapter 12: Solutions" }, true],
    [{ title: "Buffer Solutions.pdf", folderPath: "Homework" }, true],
    [{ title: "Chapter 12: Solutions", folderPath: "Solutions" }, true],
  ];
  for (const [signals, key] of cases) assert.equal(isAnswerKeyLike(signals), key, JSON.stringify(signals));
});
