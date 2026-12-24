import { test } from "node:test";
import assert from "node:assert/strict";
import { courseMatches, courseWords } from "../src/lib/course-search.ts";

test("handles numbered coursework, shortcuts, punctuation and accents", () => {
  for (const [term, title] of [
    ["HW5", "Homework 05 — Review.pdf"],
    ["homework #05", "hw_5"],
    ["concept check 5", "Concept check 05"],
    ["pset02", "Problem Set 2"],
    ["STAT134", "STAT 134"],
    ["lecture 1", "Lec01_Fourier"],
    ["mt1", "Midterm 1"],
    ["resume", "Résumé"],
    ["wk6", "Week 06"],
    ["概率", "概率论"],
  ]) {
    assert.ok(courseMatches(courseWords(term!), title), term);
  }
  assert.ok(courseMatches(courseWords("fall stat"), "STAT 134", "Fall 2026"));
  assert.ok(courseMatches(courseWords(""), null));
});

test("numbers do not match other assignments and missing words matter", () => {
  for (const candidate of ["HW 15", "HW 50", "HW", "Lab 05", "Homework 0050"]) {
    assert.equal(courseMatches(courseWords("hw 5"), candidate), false);
  }
  assert.equal(courseMatches(courseWords("homework review"), "Homework"), false);
});
