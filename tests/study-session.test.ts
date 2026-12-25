import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  PARTNER_DRAFT_FILE, PARTNER_DRAFTS, SESSION_MINUTES, STUDY_WINDOWS, studySession, studyTimeRequest, type PrepStep,
} from "../src/lib/study-session.ts";

test("a private Perch prompt uses the full selected session and fixed hours without booking", () => {
  assert.deepEqual(STUDY_WINDOWS, ["9 am to 5 pm", "5 pm to 9 pm"]);
  for (const minutes of SESSION_MINUTES) {
    for (const hours of STUDY_WINDOWS) {
      assert.equal(studyTimeRequest(minutes, hours),
        `Find up to three ${minutes}-minute study blocks in the next seven days, one per day from ${hours}. ` +
        "Check only Google Calendar free/busy times. Don’t book anything.");
    }
  }
});

test("Perch is offered as a private beta, after Mesh, and never as the only way", () => {
  const read = (name: string) => readFileSync(new URL(`../src/components/study/${name}.tsx`, import.meta.url), "utf8");
  const request = read("StudyTimeRequest");
  assert.match(request, /<summary[\s\S]*Perch[\s\S]*private beta[\s\S]*<\/summary>/);
  assert.match(request, /href="https:\/\/perch\.canvascope\.org"/);
  const session = read("StudySession");
  assert.ok(session.indexOf("mesh.canvascope.org") < session.indexOf("<StudyTimeRequest"));
  const partner = read("PartnerQuestion");
  assert.match(partner, /\["Mesh", "Perch"\]/);
  assert.match(partner, /private beta/);
});

test("the optional time request can only write the preview to the clipboard", () => {
  const file = new URL("../src/components/study/StudyTimeRequest.tsx", import.meta.url);
  const source = readFileSync(file, "utf8");
  assert.match(source, /onClick=\{copyRequest\}/);
  assert.match(source, /navigator\.clipboard\.writeText\(text\)/);
  assert.match(source, /readOnly aria-label="Study time request" value=\{text\}/);
  assert.doesNotMatch(source, /readText\(|fetch\(|window\.|localStorage|sessionStorage|userId|courseId/);
});

test("every solo agenda fits the selected time and reserves most of it for practice", () => {
  for (const minutes of SESSION_MINUTES) {
    const { steps, completed, minutesLeft } = studySession(minutes, new Set());
    assert.deepEqual(steps.map((step) => step.id), ["recall", "practice", "check"]);
    assert.ok(steps.every((step) => Number.isInteger(step.minutes) && step.minutes > 0));
    assert.ok(steps[1].minutes > minutes / 2);
    assert.equal(completed, 0);
    assert.equal(minutesLeft, minutes);
  }
});

test("the estimate follows any completion order and respects a revised time budget", () => {
  const done = new Set<PrepStep>(["check", "recall"]);
  for (const [budget, expected] of [[15, 9], [30, 20], [60, 40]] as const) {
    const plan = studySession(budget, done);
    assert.equal(plan.completed, 2);
    assert.equal(plan.minutesLeft, expected);
  }
  done.add("practice");
  assert.equal(studySession(30, done).minutesLeft, 0);
  done.delete("recall");
  assert.equal(studySession(30, done).minutesLeft, 5);
});

test("the Mesh link carries the session length and nothing else, without a referrer", () => {
  const source = readFileSync(new URL("../src/components/study/StudySession.tsx", import.meta.url), "utf8");
  const anchor = source.match(/<a\s+[^>]+>/)?.[0] ?? "";
  assert.match(anchor, /href=\{`https:\/\/mesh\.canvascope\.org\/study#minutes=\$\{minutes\}`\}/);
  assert.match(source, /Find a time to study together/);
  // Mesh takes 15 to 240 minutes in steps of 15, and ignores anything else.
  for (const minutes of SESSION_MINUTES) assert.ok(minutes >= 15 && minutes <= 240 && minutes % 15 === 0);
  assert.match(anchor, /target="_blank"/);
  assert.match(anchor, /rel="noopener noreferrer"/);
  assert.match(anchor, /referrerPolicy="no-referrer"/);
  assert.doesNotMatch(source, /next\/link|clipboard|fetch\(|window\.open|localStorage|sessionStorage/);
});

test("Perch and Mesh receive the same fixed question, both options and nothing else", () => {
  assert.deepEqual(PARTNER_DRAFTS, {
    Perch: "Draft a Mesh choice: How should we study? Compare explanations or Quiz each other",
    Mesh: '{"purpose":"How should we study?","question":{"kind":"choice","options":["Compare explanations","Quiz each other"]}}',
  });
});

test("the local file is exactly the Mesh clipboard draft and uses a generic name", async () => {
  assert.equal(PARTNER_DRAFT_FILE.name, "mesh-draft.json");
  assert.ok(PARTNER_DRAFT_FILE.href.startsWith("data:application/json;charset=utf-8,"));
  const file = await fetch(PARTNER_DRAFT_FILE.href);
  assert.equal(await file.text(), PARTNER_DRAFTS.Mesh);
});

test("the optional partner question stays local and opens an empty Inbox without a referrer", () => {
  const source = readFileSync(new URL("../src/components/study/PartnerQuestion.tsx", import.meta.url), "utf8");
  const anchors = source.match(/<a\s+[^>]+>/g) ?? [];
  assert.equal(anchors.length, 2);
  const download = anchors.find((anchor) => anchor.includes("download=")) ?? "";
  assert.match(download, /href=\{PARTNER_DRAFT_FILE.href\} download=\{PARTNER_DRAFT_FILE.name\}/);
  const inbox = anchors.find((anchor) => anchor !== download) ?? "";
  assert.match(inbox, /href="https:\/\/mesh\.canvascope\.org\/inbox"/);
  assert.match(inbox, /target="_blank"/);
  assert.match(inbox, /rel="noopener noreferrer"/);
  assert.match(inbox, /referrerPolicy="no-referrer"/);
  assert.doesNotMatch(source, /next\/link|fetch\(|window\.open|localStorage|sessionStorage|readText\(/);
});
