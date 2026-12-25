import assert from "node:assert/strict";
import { test } from "node:test";

import { modesUsed, practiceRecords, recordTurns, recordZone, type MessageRow } from "../src/lib/usage-record.ts";

const row = (extra: Partial<MessageRow>): MessageRow => ({
  id: "m", conversation_id: "c", role: "user", content: "", sources: [], blocks: null, meta: null,
  policy_mode: null, created_at: "2026-12-20T03:30:00Z", ...extra,
});
const source = (n: number, title: string) => ({
  n, title, unit_id: "u" + n, source_id: "s" + n, unit_type: "chunk", page_start: n, page_end: n,
  t_start_ms: null, t_end_ms: null, snippet: "",
});

test("a question keeps its text and photos, and a reply lists only the sources it cited", () => {
  const turns = recordTurns([
    row({ id: "1", content: "What is a prior?", meta: { images: ["u/chat/a.jpg"] } }),
    row({ id: "2", role: "assistant", content: "Start from the definition [2].", policy_mode: "guided",
      sources: [source(1, "Syllabus"), source(2, "Lecture 7")] }),
  ]);
  assert.deepEqual(turns, [
    { id: "1", by: "student", at: "2026-12-20T03:30:00Z", text: "What is a prior?", photos: ["u/chat/a.jpg"] },
    { id: "2", by: "polya", mode: "guided", parts: [{ kind: "text", text: "Start from the definition [2]." }],
      sources: [{ n: 2, label: "Lecture 7, p.2" }] },
  ]);
});

test("study modes are named in the order they were used, including a return to an earlier one", () => {
  const reply = (id: string, policy_mode: string | null) => row({ id, role: "assistant", content: "Hi.", policy_mode });
  const turns = recordTurns([reply("1", "guided"), row({ id: "2" }), reply("3", "guided"), reply("4", "open"), reply("5", null), reply("6", "guided")]);
  assert.deepEqual(modesUsed(turns), ["Guided", "Open", "Guided"]);
});

test("coach turns keep what the student did and the questions Polya asked", () => {
  const turns = recordTurns([
    row({ id: "0", content: "(Opened the exam coach.)", meta: { kind: "open" } }),
    row({ id: "1", content: "(Answered.)", meta: { kind: "attempt", attempt_id: "a", question_id: "q", right: 1, total: 2 } }),
    row({ id: "2", role: "assistant", content: "x", blocks: [
      { type: "text", text: "Try this." },
      { type: "block", block: { type: "question", question: { id: "q", stem: "Find P(A).", parts: [{ kind: "numeric", prompt: "P(A)?" }] } } },
      { type: "block", block: { type: "replies", replies: ["Next"] } },
    ] }),
  ]);
  assert.deepEqual(turns[0], { id: "1", by: "event", at: "2026-12-20T03:30:00Z", text: "I answered a question: 1 of 2 right" });
  assert.deepEqual(turns[1].by === "polya" && turns[1].parts,
    [{ kind: "text", text: "Try this." }, { kind: "text", text: "Practice question: Find P(A)." }]);
  assert.equal(turns.length, 2);
});

test("practice lists every try in order with the student's own answers and no answer key", () => {
  const [exam] = practiceRecords({
    exams: [{ id: "e", title: "Final" }, { id: "none", title: "Unused" }],
    questions: [{ id: "q", exam_id: "e", stem: "Pick.", parts: [
      { kind: "mc", prompt: "Which?", options: ["red", "blue"] }, { kind: "numeric", prompt: "How many?" }] }],
    attempts: [
      { id: "2", question_id: "q", exam_id: "e", created_at: "2026-12-21T00:00:00Z",
        responses: [{ kind: "mc", choice: 1 }, { kind: "numeric", answer: "4" }], results: [{ ok: true, correct: true }, { ok: true, correct: true }] },
      { id: "1", question_id: "q", exam_id: "e", created_at: "2026-12-20T00:00:00Z",
        responses: [{ kind: "mc", choice: 0 }, { kind: "numeric", answer: "" }], results: [{ ok: true, correct: false }, { ok: true, correct: false }] },
    ],
  });
  assert.equal(exam.title, "Final");
  assert.deepEqual(exam.questions[0].prompts, ["Which?", "How many?"]);
  assert.deepEqual(exam.questions[0].tries, [
    { id: "1", at: "2026-12-20T00:00:00Z", answers: ["red", "No answer"], score: "0 of 2 right" },
    { id: "2", at: "2026-12-21T00:00:00Z", answers: ["blue", "4"], score: "2 of 2 right" },
  ]);
});

test("dates follow the student's time zone", () => {
  const berkeley = recordZone("America/Los_Angeles");
  assert.equal(berkeley.time("2026-12-20T03:30:00Z"), "Dec 19, 2026, 7:30 PM");
  assert.equal(berkeley.day("2026-12-20T03:30:00Z"), "Dec 19, 2026");
  assert.equal(berkeley.name, "Pacific Time");
  assert.equal(recordZone("Asia/Kolkata").day("2026-12-19T20:00:00Z"), "Dec 20, 2026");
});
