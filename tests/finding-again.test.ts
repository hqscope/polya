import test from "node:test";
import assert from "node:assert/strict";

import { againPrompt } from "../src/lib/answer-check.ts";
import { searchOtherCourses, searchPassages } from "../src/lib/material-data.ts";
import { passageExcerpt, replaceTarget, type Material } from "../src/lib/materials.ts";
import { messageHref, messagePatterns, searchExams, searchMessages } from "../src/lib/message-search.ts";
import { answerIndex, messageIndex } from "../src/lib/saved-answers.ts";
import { isOwnUpload } from "../supabase/functions/_shared/file-replacement.ts";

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

test("message search covers every course and exam of this student, says where each is, and drops anyone else's", async () => {
  const thread = { id: id(9), user_id: user, course_id: course, exam_id: null, title: "Vectors",
    polya_courses: { name: "Multivariable Calculus", code: "MATH 53" }, polya_exams: null };
  const row = { id: id(10), role: "user", user_id: user, created_at: "2026-12-01", conversation_id: thread.id,
    content: "Why is the cross product zero?", polya_conversations: thread };
  const { db, calls } = fakeQuery([
    row,
    { ...row, id: id(11), role: "assistant", polya_conversations: { ...thread, course_id: id(6), polya_courses: { name: "Physics", code: null } } },
    { ...row, id: id(12), user_id: id(7) },
    { ...row, id: id(13), polya_conversations: { ...thread, user_id: id(7) } },
    { ...row, id: id(14), polya_conversations: { ...thread, exam_id: id(5), title: "Midterm", polya_exams: { title: "Midterm 2" } } },
  ]);
  const hits = await searchMessages(db, { userId: user, query: "cross product", signal });
  assert.deepEqual(hits.map((hit) => [hit.mine, hit.courseName, hit.title, messageHref(hit)]), [
    [true, "MATH 53", "Vectors", `/app/courses/${course}?c=${id(9)}&answer=${id(10)}`],
    [false, "Physics", "Vectors", `/app/courses/${id(6)}?c=${id(9)}&answer=${id(11)}`],
    [true, "MATH 53", "Midterm 2", `/app/courses/${course}/study/${id(5)}?answer=${id(14)}`],
  ]);
  assert.ok(calls.some((call) => call[0] === "eq" && call[1] === "user_id" && call[2] === user));
  assert.ok(calls.some((call) => call[0] === "is" && call[1] === "meta->>kind"), "an exam's own notes aren't messages");
  assert.deepEqual(calls.filter((call) => call[0] === "ilike"), [["ilike", "content", "%cross%"], ["ilike", "content", "%product%"]]);
  await assert.rejects(searchMessages(fakeQuery(null, { message: "down" }).db, { userId: user, query: "cross", signal }));
});

test("exams in every course are found by name", async () => {
  const { db, calls } = fakeQuery([{ id: id(5), course_id: id(6), title: "Midterm 2", polya_courses: { name: "Physics", code: "" } }]);
  assert.deepEqual(await searchExams(db, { userId: user, query: "midterm", signal }), [{ id: id(5), title: "Midterm 2", course: id(6), courseName: "Physics" }]);
  assert.ok(calls.some((call) => call[0] === "eq" && call[1] === "user_id" && call[2] === user));
  assert.deepEqual(calls.filter((call) => call[0] === "ilike"), [["ilike", "title", "%midterm%"]]);
  await assert.rejects(searchExams(fakeQuery(null, {}).db, { userId: user, query: "midterm", signal }));
});

const file = (n: number, title: string, content_role = "material", course_id = id(6)) => ({ id: id(n), course_id, title, status: "ready", content_role,
  module_name: null, folder_path: null, source_kind: "pdf", origin: "canvas_file", created_at: "2026-12-01" });
const unit = (n: number, source: number) => ({ unit_id: id(n), source_id: id(source), unit_type: "chunk", content_role: "material", ordinal: 0,
  heading_path: null, page_start: 2, page_end: 2, t_start_ms: null, t_end_ms: null, title: "x", content: "Gauss law problem" });

test("files in another course follow that course's study mode", async () => {
  const courses = [{ id: id(6), name: "Physics", code: "PHYS 7B" }, { id: id(8), name: "Chemistry", code: null }];
  const search = (mode: string) => {
    let sources = 0;
    const db = {
      from: (table: string) => table === "polya_courses" ? fakeQuery(courses).db
        // Chemistry has no mode of its own, so it's guided whatever the other is.
        : table === "polya_course_policies" ? fakeQuery([{ course_id: id(6), mode }]).db
        // By name first, then the files the passages are in. One is a key saved as ordinary material.
        : fakeQuery(sources++ === 0
          ? [file(40, "Gauss notes"), file(41, "Gauss solutions", "solution_key"), file(44, "Gauss solutions", "solution_key", id(8))]
          : [file(42, "Lecture 4"), file(43, "Homework 4 solutions")]).db,
      rpc: (_: string, { p_course_id }: { p_course_id: string }) => fakeQuery(p_course_id === id(6) ? [unit(30, 42), unit(31, 43)] : []).db,
    };
    return searchOtherCourses(db as never, { userId: user, courseId: course, query: "gauss", signal });
  };
  assert.deepEqual((await search("guided")).map((hit) => [hit.sourceId, hit.unitId, hit.courseName]), [[id(40), undefined, "PHYS 7B"], [id(42), id(30), "PHYS 7B"]]);
  assert.deepEqual((await search("open")).map((hit) => hit.sourceId), [id(40), id(41), id(42)]);
});

test("a short name like HW 4 is matched, and a twelfth course is searched too", async () => {
  const names = fakeQuery([file(40, "HW 4")]);
  const searched: string[] = [];
  const db = {
    from: (table: string) => table === "polya_courses" ? fakeQuery(Array.from({ length: 11 }, (_, i) => ({ id: id(60 + i), name: "x", code: null }))).db
      : table === "polya_course_policies" ? fakeQuery([]).db : names.db,
    rpc: (_: string, { p_course_id }: { p_course_id: string }) => { searched.push(p_course_id); return fakeQuery([]).db; },
  };
  await searchOtherCourses(db as never, { userId: user, courseId: course, query: "hw 4", signal });
  assert.deepEqual(names.calls.filter((call) => call[0] === "ilike"), [["ilike", "title", "%hw%"], ["ilike", "title", "%4%"]]);
  assert.equal(searched.length, 11);
});

test("a new copy goes to the file it was for, and only for the student's own files", () => {
  const own = (n: number, origin: string, replaces?: string) => ({ id: id(n), origin, replaces }) as Material;
  const mine = own(1, "upload_file");
  const copy = own(2, "upload_file", id(1));
  assert.equal(replaceTarget(mine, [mine, copy]), mine);
  assert.equal(replaceTarget(copy, [mine, copy]), mine);
  assert.equal(replaceTarget(copy, [copy]), null);
  assert.equal(replaceTarget(own(3, "canvas_file"), [mine]), null);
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
    const files = fakeQuery([{ id: id(40), title: "Lecture 3", status: "ready", content_role: "material", module_name: null, folder_path: null }]);
    const db = { from: (table: string) => table === "polya_sources" ? files.db : policy.db, rpc: (...args: unknown[]) => { passages.calls.push(["rpc", ...args]); return passages.db; } };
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
