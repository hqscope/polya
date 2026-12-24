import { test } from "node:test";
import assert from "node:assert/strict";
import { courseHint, coursePickerPath, matchesSchool } from "../src/lib/course-handoff.ts";
import { loginPathFor, sanitizeNextPath } from "../src/lib/auth/next-path.ts";

const hint = { canvasCourseId: "9007199254740999", canvasHost: "canvas.my-school.edu" };

test("a course hint keeps a large Canvas id precise, normalizes case and drops extra input", () => {
  assert.deepEqual(courseHint({ ...hint, canvasHost: "CANVAS.My-School.edu", prompt: "discard" }), hint);
  const path = coursePickerPath(hint);
  assert.equal(path, "/app/connect?canvasCourseId=9007199254740999&canvasHost=canvas.my-school.edu");
  assert.equal(sanitizeNextPath(path), path);
  assert.equal(loginPathFor(path), "/login?next=" + encodeURIComponent(path));
});

test("accept only one numeric id and one bare host, never a link, port, address or credentials", () => {
  for (const canvasCourseId of [undefined, "", "0", "005", "-1", "+2", "1e3", "1.5", "5/6", "7\n", "8".repeat(21), ["7", "8"]]) {
    assert.equal(courseHint({ ...hint, canvasCourseId }), null);
  }
  for (const canvasHost of [undefined, "", "localhost", "127.0.0.1", "a..edu", "-a.edu", "a-.edu", "a.edu:44",
    "https://a.edu", "a.edu/", "a.edu?x", "a.edu@b.edu", "a.edu\n", "a".repeat(64) + ".edu", ["a.edu", "b.edu"]]) {
    assert.equal(courseHint({ ...hint, canvasHost }), null);
  }
});

test("IDs overlap between schools, so compare the exact saved HTTPS host", () => {
  assert.ok(matchesSchool("https://CANVAS.my-school.edu/", hint));
  for (const url of ["https://canvas.my-school.edu.example.com", "https://my-school.edu",
    "https://x.canvas.my-school.edu", "http://canvas.my-school.edu", "https://canvas.my-school.edu:1234", "bad"]) {
    assert.equal(matchesSchool(url, hint), false);
  }
});
