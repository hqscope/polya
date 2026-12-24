import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  COURSE_BATCH_SIZE,
  extensionArrivals,
  importOutcome,
  libraryDestination,
  savedSchools,
  schoolName,
  selectedCourses,
  setupMethod,
  uniqueCourses,
  type LibraryCourse,
} from "../src/lib/course-setup.ts";
import { chooseConnection, EMPTY_CHOICE, pickConnection, setConnectionAside } from "../src/lib/canvas-connection.ts";
import type { CanvasConnection, CanvasCourseOption, StartedCourse } from "../src/lib/types.ts";

const hint = { canvasHost: "canvas.campus.edu", canvasCourseId: "9007199254740999" };
const school: CanvasConnection = {
  id: "school", base_url: "https://CANVAS.campus.edu/", canvas_user_name: null, status: "active",
};
const other = { ...school, id: "other", base_url: "https://other.campus.edu" };
const course = (id: string): CanvasCourseOption => ({
  canvas_course_id: id, name: "Studio " + id, code: "LAB " + id, term_name: null,
});
const row = (id: string, status = "complete"): LibraryCourse => ({
  id: "local-" + id, connection_id: school.id, canvas_course_id: id, import_status: status,
});
const started = (id: string): StartedCourse => ({
  course_id: "local-" + id, canvas_course_id: id, name: "Studio " + id, source_count: 0, queued: 0, refreshed: 0,
});

test("entry points accept a single known method and honor the Canvas link first", () => {
  for (const method of ["extension", "canvas", "website"]) {
    assert.equal(setupMethod(method, null), method);
    assert.equal(setupMethod(method, hint), null);
  }
  for (const method of [undefined, "token", ["canvas", "website"], "https://campus.edu"]) {
    assert.equal(setupMethod(method, null), null);
  }
});

test("only active schools on the incoming host qualify and a remembered preference cannot override it", () => {
  const invalid: CanvasConnection = { ...school, id: "invalid", status: "invalid" };
  const all = [invalid, school, other];
  assert.deepEqual(savedSchools(all, null), [school, other]);
  assert.deepEqual(savedSchools(all, hint), [school]);
  assert.equal(pickConnection(savedSchools(all, hint), chooseConnection(EMPTY_CHOICE, other.id)), school);
  assert.equal(pickConnection(savedSchools(all, hint), setConnectionAside(EMPTY_CHOICE, school.id)), null);
  assert.deepEqual(savedSchools([other, invalid, { ...school, base_url: "broken" }], hint), []);
  assert.equal(schoolName(school), hint.canvasHost);
  assert.equal(schoolName({ ...school, base_url: "broken" }), "Saved Canvas");
});

test("existing courses only link to the verified school and failed imports link to materials", () => {
  assert.equal(libraryDestination(row("7"), "school"), "/app/courses/local-7");
  assert.equal(libraryDestination(row("7", "failed"), "school"), "/app/courses/local-7/materials");
  assert.equal(libraryDestination(row("7"), "other"), null);
  assert.equal(libraryDestination({ ...row("7"), connection_id: null }, "school"), null);
});

test("the full selection survives a search and excludes existing numbers, even for another school", () => {
  const courses = uniqueCourses([course("1"), course("2"), course("1"), course("3"), course("4")]);
  assert.equal(courses.length, 4);
  const selected = new Set(["4", "1", "2", "3", "gone"]);
  const imported = new Map([["2", row("2")], ["3", { ...row("3"), connection_id: "other" }]]);
  assert.deepEqual(selectedCourses(courses, selected, imported), ["1", "4"]);
  imported.set("1", row("1", "importing"));
  assert.deepEqual(selectedCourses(courses, selected, imported), ["4"]);
});

test("the picker batch cap matches the import endpoint", () => {
  const path = new URL("../supabase/functions/polya-import/index.ts", import.meta.url);
  const max = readFileSync(path, "utf8").match(/const MAX_COURSES_PER_START = (\d+)/);
  assert.equal(COURSE_BATCH_SIZE, Number(max?.[1]));
});

test("a partial import leaves only the unsuccessful courses selected and ignores unrelated responses", () => {
  const requested = ["2", "3", "7"];
  const received = [started("2"), started("2"), started("7"), started("8")];
  assert.deepEqual(importOutcome(requested, received, school.id), {
    added: [row("2", "importing"), row("7", "importing")],
    remaining: ["3"],
  });
  assert.deepEqual(importOutcome(requested, [], school.id), { added: [], remaining: requested });
  assert.deepEqual(importOutcome(["2"], [{ ...started("2"), course_id: "" }], school.id).remaining, ["2"]);
});

test("extension checks ignore sites, failures, preexisting imports and unrelated Canvas IDs", () => {
  const previous = [row("1", "importing"), row("2"), row("3", "failed")];
  const restarted = row("3", "importing");
  const arrived = { ...row(hint.canvasCourseId), connection_id: null };
  const current = [
    row("1"), row("2"), restarted, row("4", "failed"), row("5", "pending"),
    row("site:https://course.example"), row("fixture-11"), row("01"), arrived,
  ];
  assert.deepEqual(extensionArrivals(previous, previous, null), []);
  assert.deepEqual(extensionArrivals(previous, current, null), [restarted, arrived]);
  assert.deepEqual(extensionArrivals(previous, current, hint), [arrived]);
  assert.deepEqual(extensionArrivals(previous, current, { ...hint, canvasCourseId: "1" }), []);
});
