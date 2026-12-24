import { test } from "node:test";
import assert from "node:assert/strict";

import { courseContext, switchHref, switchResults } from "../src/lib/course-switch.ts";

const english = { id: "c10", name: "English for CS 61B", code: null };
const cs = { id: "c1", name: "Data Structures", code: "CS 61B" };
const math = { id: "c2", name: "Théorie des nombres", code: "MATH 051" };
const courses = [english, cs, math];

test("starts in the current course and section, including nested study paths", () => {
  assert.deepEqual(courseContext(courses, "/app/courses/c10/study/mock"), { current: english, tab: "study" });
  assert.deepEqual(courseContext(courses, "/app/courses/c1/materials"), { current: cs, tab: "materials" });
  for (const path of ["/app", "/app/connect", "/app/courses/removed/study"]) {
    assert.deepEqual(courseContext(courses, path), { current: undefined, tab: "chat" });
  }
});

test("the current course moves up without reordering the sidebar or introducing a stale course", () => {
  assert.deepEqual(switchResults(courses, "", cs.id), [cs, english, math]);
  assert.deepEqual(switchResults(courses, "", "removed"), [english, cs, math]);
  assert.deepEqual(switchResults([], "", cs.id), []);
  assert.deepEqual(courses, [english, cs, math]);
});

test("matches normalized names and codes and ranks full matches first", () => {
  assert.deepEqual(switchResults(courses, "cs61b", english.id), [cs, english]);
  assert.deepEqual(switchResults(courses, "CS"), [english, cs]);
  assert.deepEqual(switchResults(courses, "math51 theorie"), [math]);
  assert.deepEqual(switchResults(courses, "51 data"), []);
  assert.deepEqual(switchResults(courses, "math 5"), []);
});

test("only a course ID and known destination contribute to the internal URL", () => {
  assert.equal(switchHref(cs, "chat"), "/app/courses/c1");
  assert.equal(switchHref(cs, "study"), "/app/courses/c1/study");
  assert.equal(switchHref(cs, "materials"), "/app/courses/c1/materials");
  assert.equal(switchHref({ ...cs, id: "a/b?x#y" }, "chat"), "/app/courses/a%2Fb%3Fx%23y");
});
