import { test } from "node:test";
import assert from "node:assert/strict";

import { loginPathFor, sanitizeNextPath } from "../src/lib/auth/next-path.ts";
import { loginDestination, loginPageContext, loginProblem } from "../src/lib/login-context.ts";

const canvas = "canvasCourseId=9007199254740999&canvasHost=canvas.example.edu";
const id = "12345678-1111-2222-3333-0123456789ab";

test("only a complete school and course pair selects the Canvas handoff", () => {
  for (const path of ["/app", "/app/connect"]) {
    const url = new URL(loginPathFor(`${path}?${canvas}&method=website`), "https://example.test");
    assert.equal(loginDestination(sanitizeNextPath(url.searchParams.get("next"))), "handoff");
    for (const query of [
      "canvasCourseId=44",
      "canvasHost=canvas.example.edu",
      "canvasHost=school.edu&canvasCourseId=0",
      "canvasHost=https://school.edu&canvasCourseId=44",
      `?${canvas}`,
      `${canvas}&canvasHost=canvas.example.edu`,
      `${canvas}&canvasCourseId=44`,
    ]) {
      assert.equal(loginDestination(`${path}?${query}`), path === "/app" ? null : "setup");
    }
  }
});

test("course setup and feedback follow the exact destination, ignoring unrelated text", () => {
  for (const method of ["canvas", "website", "extension", "files"]) {
    assert.equal(loginDestination(`/app/connect?method=${method}`), method);
  }
  assert.equal(loginDestination("/app/connect?method=website&method=canvas"), "setup");
  assert.equal(loginDestination("/app/connect?method=untrusted"), "setup");
  assert.equal(loginDestination(`/app/feedback?${canvas}`), "feedback");
  for (const path of ["/app", "/app?method=website", "/app/connect/subpath", "/app?next=/app/feedback", "/app/feedback-old", "//example.test/app/feedback"]) {
    assert.equal(loginDestination(path), null);
  }
});

test("course context requires the matching local route and record IDs", () => {
  const course = `/app/courses/${id}`;
  assert.equal(loginDestination(course), "chat");
  assert.equal(loginDestination(course + "/materials?file=private"), "materials");
  assert.equal(loginDestination(course + "/study"), "study");
  assert.equal(loginDestination(course + "/study/" + id), "study");
  assert.equal(loginDestination(`${course}/study/${id}/mock/${id}`), "mock");
  for (const suffix of ["/study/title", "/unrecognized", "/materials/other", `/study/${id}/mock/invalid`]) {
    assert.equal(loginDestination(course + suffix), null);
  }
  assert.equal(loginDestination("/app/courses/course-name/materials"), null);
});

test("connection hints return only a known label and never a private code or app name", () => {
  assert.equal(loginDestination("/app/authorize?authorization_id=private&app=other"), "authorize");
  assert.equal(loginDestination("/app/authorize?authorization_id=one&authorization_id=two"), null);
  assert.equal(loginDestination("/connect/gradescope"), "gradescope");
  assert.equal(loginDestination("/connect/imessage?code=private123"), "imessage");
  assert.equal(loginDestination("/connect/imessage?code=private123&code=duplicate"), null);
  assert.equal(loginDestination("/connect/imessage?code=1"), null);
});

test("the setup preview follows the return screen without exposing the link or implying a match", () => {
  assert.deepEqual(loginPageContext("/app"), { destination: null, guide: "canvas" });
  assert.deepEqual(loginPageContext("/app/connect"), { destination: "setup", guide: "canvas" });
  for (const method of ["canvas", "website", "extension"]) {
    const next = "/app/connect?method=" + method;
    assert.deepEqual(loginPageContext(next), { destination: method, guide: method });
    assert.deepEqual(loginPageContext(next + "&" + canvas), { destination: "handoff", guide: "picker" });
  }
  assert.deepEqual(loginPageContext("/app?" + canvas + "&private=details"), { destination: "handoff", guide: "handoff" });
  assert.equal(loginPageContext("/app/connect?" + canvas + "&canvasCourseId=8").guide, "canvas");
  for (const path of [
    "/app?" + canvas + "&canvasHost=untrusted", "/app?canvasCourseId=123", "/app?canvasHost=example.edu",
    "/app/feedback", "/app/authorize?authorization_id=private", "/connect/imessage?code=private123",
    "/connect/gradescope", "/app/courses/" + id + "/study", "/app/other?" + canvas,
  ]) assert.equal(loginPageContext(path).guide, null);
});

test("interruption guidance distinguishes known failures and never repeats untrusted errors", () => {
  assert.equal(loginProblem(undefined), null);
  assert.equal(loginProblem(""), null);
  assert.match(loginProblem("missing_code")!, /stopped early/);
  assert.match(loginProblem("auth_callback_failed")!, /finish signing you in/);
  assert.match(loginProblem("oauth_start_failed")!, /couldn’t start/);
  assert.equal(loginProblem("private text"), loginProblem(["missing_code", "private text"]));
  assert.doesNotMatch(loginProblem("private text")!, /private text/);
});
