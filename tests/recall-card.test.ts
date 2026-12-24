import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { emptyCard, readyToRecall, updateCard } from "../src/lib/recall-card.ts";
import { PARTNER_DRAFT_FILE, PARTNER_DRAFTS } from "../src/lib/study-session.ts";

const written = {
  ...emptyCard,
  question: "Why change the units?",
  note: "Make the units consistent before adding.",
};
const recalling = updateCard(written, { type: "hide" });
const attempted = updateCard(recalling, { type: "change", field: "answer", value: "Both terms need the same units." });

test("a cue and a separate note are both needed before private recall", () => {
  for (const draft of [emptyCard, { ...written, question: " " }, { ...written, note: "\n\t" }]) {
    assert.equal(readyToRecall(draft), false);
    assert.equal(updateCard(draft, { type: "hide" }), draft);
  }
  assert.equal(readyToRecall(written), true);
  assert.deepEqual(recalling, { ...written, step: "recall" });
  assert.equal(updateCard(written, { type: "change", field: "answer", value: "early" }), written);
  assert.equal(updateCard(recalling, { type: "change", field: "note", value: "hidden" }), recalling);
});

test("compare requires an attempt and retry keeps only the cue and note", () => {
  assert.equal(updateCard(written, { type: "compare" }), written);
  const blank = { ...recalling, answer: "  \n" };
  assert.equal(updateCard(blank, { type: "compare" }), blank);
  assert.equal(updateCard(attempted, { type: "retry" }), attempted);
  const compared = updateCard(attempted, { type: "compare" });
  assert.deepEqual(compared, { ...attempted, step: "compare" });
  assert.equal(updateCard(compared, { type: "change", field: "answer", value: "late" }), compared);
  assert.deepEqual(updateCard(compared, { type: "retry" }), recalling);
});

test("editing the reference keeps a typed attempt and clearing any stage removes all text", () => {
  const editing = updateCard(attempted, { type: "edit" });
  const revised = updateCard(editing, { type: "change", field: "note", value: "Check units first." });
  assert.deepEqual(updateCard(revised, { type: "hide" }), { ...attempted, note: "Check units first." });
  for (const card of [written, recalling, attempted, editing, revised, updateCard(attempted, { type: "compare" })]) {
    assert.deepEqual(updateCard(card, { type: "clear" }), { step: "write", question: "", note: "", answer: "" });
  }
});

test("the exercise is owned by one user and course and stays separate from the fixed partner handoffs", () => {
  const read = (path: string) => readFileSync(new URL("../src/" + path, import.meta.url), "utf8");
  const page = read("app/app/courses/[id]/study/page.tsx");
  assert.ok(page.includes('<StudySession key={`${user.id}:${id}`} />'));
  assert.match(read("components/study/StudySession.tsx"), /<PartnerQuestion \/>\s*<RecallCard \/>/);
  for (const path of ["components/study/RecallCard.tsx", "lib/recall-card.ts"]) {
    assert.doesNotMatch(read(path), /fetch\(|clipboard|[sS]torage|href=|<form|userId|courseId|PARTNER_DRAFT/);
  }
  for (const text of [written.question, written.note, attempted.answer]) {
    for (const output of [PARTNER_DRAFTS.Perch, PARTNER_DRAFTS.Mesh, decodeURIComponent(PARTNER_DRAFT_FILE.href)]) {
      assert.ok(!output.includes(text));
    }
  }
});
