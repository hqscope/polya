import test from "node:test";
import assert from "node:assert/strict";

import { againPrompt } from "../src/lib/answer-check.ts";
import { searchPassages } from "../src/lib/material-data.ts";
import { isOwnUpload, passageExcerpt } from "../src/lib/materials.ts";
import { messagePatterns, searchMessages } from "../src/lib/message-search.ts";
import { answerIndex, messageIndex } from "../src/lib/saved-answers.ts";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = id(1);
const course = id(2);
const signal = new AbortController().signal;

// Records every call and answers with `rows` when awaited.
function fakeQuery(rows: unknown, error: unknown = null) {
  const calls: unknown[][] = [];
  const query: object = new Proxy({}, {
    get: (_, name) => name === "then"
      ? (done: (value: unknown) => void) => done({ data: rows, error })
      : (...args: unknown[]) => { calls.push([String(name), ...args]); return query; },
  });
  return { db: query as never, calls };
}

test("typed wildcards are searched for as plain text", () => {
  assert.deepEqual(messagePatterns("50% a_b c\\d"), ["%50\\%%", "%a\\_b%", "%c\\\\d%"]);
  assert.deepEqual(messagePatterns("a*b*"), ["%a_b_%"]);
  assert.deepEqual(messagePatterns("  to it "), []);
  assert.deepEqual(messagePatterns(""), []);
});

test("message search stays in this student's course and drops anything else", async () => {
  const thread = { id: id(9), user_id: user, course_id: course, exam_id: null, title: "Vectors" };
  const row = { id: id(10), role: "user", user_id: user, created_at: "2026-12-01", conversation_id: thread.id,
    content: "Why is the cross product zero?", polya_conversations: thread };
  const { db, calls } = fakeQuery([
    row,
    { ...row, id: id(11), role: "assistant" },
    { ...row, id: id(12), user_id: id(7) },
    { ...row, id: id(13), polya_conversations: { ...thread, course_id: id(6) } },
    { ...row, id: id(14), polya_conversations: { ...thread, exam_id: id(5) } },
  ]);
  const hits = await searchMessages(db, { userId: user, courseId: course, query: "cross product", signal });
  assert.deepEqual(hits.map((hit) => [hit.id, hit.mine]), [[id(10), true], [id(11), false]]);
  assert.ok(calls.some((call) => call[0] === "eq" && call[1] === "user_id" && call[2] === user));
  assert.deepEqual(calls.filter((call) => call[0] === "ilike"), [["ilike", "content", "%cross%"], ["ilike", "content", "%product%"]]);
  await assert.rejects(searchMessages(fakeQuery(null, { message: "down" }).db, { userId: user, courseId: course, query: "cross", signal }));
});

test("a link can point at a question, but only a reply sets the sources", () => {
  const turns = [{ role: "user", id: id(20) }, { role: "assistant", id: id(21) }];
  assert.equal(messageIndex(turns, id(20)), 0);
  assert.equal(answerIndex(turns, id(20)), null);
  assert.equal(messageIndex(turns, id(22)), null);
  assert.equal(messageIndex(turns, "x"), null);
});

test("search inside files follows the study mode set now, and hides repeats and a copy still being read", async () => {
  const unit = { unit_id: id(30), source_id: id(40), unit_type: "chunk", content_role: "material", ordinal: 3, heading_path: null,
    page_start: 4, page_end: 4, t_start_ms: null, t_end_ms: null, title: "Lecture 3", content: "Work is a line integral." };
  const rows = [unit, { ...unit, unit_id: id(31), content_role: "solution_key" },
    { ...unit, unit_id: id(32), ordinal: 1_000_003 }, { ...unit, unit_id: id(33), unit_type: "procedure" }];
  const search = (mode: string, found: unknown = rows, error: unknown = null) => {
    const policy = fakeQuery({ mode });
    const passages = fakeQuery(found, error);
    const db = { from: () => policy.db, rpc: (...args: unknown[]) => { passages.calls.push(["rpc", ...args]); return passages.db; } };
    return { calls: passages.calls, run: () => searchPassages(db as never, { userId: user, courseId: course, query: "line integral", signal }) };
  };
  const guided = search("guided");
  assert.deepEqual(await guided.run(), { mode: "guided", hits: [
    { sourceId: id(40), unitId: id(30), title: "Lecture 3", location: "Page 4", excerpt: "Work is a line integral." },
  ] });
  assert.deepEqual((guided.calls[0]![2] as { p_exclude_roles: string[] }).p_exclude_roles, ["solution_key"]);
  assert.deepEqual((await search("open").run()).hits.map((hit) => hit.unitId), [id(30), id(31)]);
  await assert.rejects(search("open", null, {}).run());
});

test("an excerpt starts near the searched word", () => {
  const text = `${"filler words here ".repeat(20)}the curl of a gradient is zero`;
  const excerpt = passageExcerpt(text, "Gradient");
  assert.ok(excerpt.startsWith("…") && excerpt.includes("curl of a gradient is zero"));
  assert.equal(passageExcerpt("Short\n\n text", "absent"), "Short text");
});

test("only files the student added can be replaced or removed", () => {
  assert.deepEqual(["upload_file", "upload_transcript", "canvas_file", "site_page", "drive_file"].map((origin) => isOwnUpload({ origin })),
    [true, true, false, false, false]);
});

test("asking again names an earlier reply, without its citation marks", () => {
  assert.ok(!againPrompt("The field is zero [1].", true).includes("The field"));
  assert.match(againPrompt("The field is zero [1, 2] inside.", false), /starts “The field is zero inside\.”$/);
  assert.ok(againPrompt("word ".repeat(500), false).length < 260);
});
