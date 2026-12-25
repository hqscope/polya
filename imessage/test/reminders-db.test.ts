// The check-in loop's per-student read against an in-memory database and a fake Gradescope. Every
// request goes through the stubbed fetch below; nothing leaves the process.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, describe, it } from "node:test";

import { clearGradescopeCache } from "../agent/lib/gradescope/store.ts";
import { clearDueReminders } from "../agent/lib/check-ins-db.ts";
import { selectCheckIns } from "../agent/lib/check-ins.ts";
import { loadStudentAssignments, loadStudentReminderData, clearSnooze, saveMarks } from "../agent/lib/reminders-db.ts";
import { checkInLink } from "./check-in-link.ts";
import { seal } from "../agent/lib/secret-box.ts";

process.env.POLYA_SUPABASE_URL = "https://db.test";
process.env.POLYA_SUPABASE_SERVICE_ROLE_KEY = "service-key";
process.env.GRADESCOPE_SECRET_KEY = randomBytes(32).toString("base64");

const STUDENT = "11111111-1111-4111-8111-111111111111";
const COURSE = "cccccccc-0000-4000-8000-000000000001";
const HW8 = "aaaaaaaa-0000-4000-8000-000000000008";
const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

type Row = Record<string, unknown>;
const tables = new Map<string, Row[]>();
/** Gradescope course pages by course id; null answers with a server error. */
const pages = new Map<string, string | null>();
const names = new Map<string, string>();

function assignmentRow(id: string, title: string, due: string, status = "No Submission"): string {
  return `<tr><th scope="row"><button data-assignment-id="${id}">${title}</button></th>
    <td class="submissionStatus"><div class="submissionStatus--${status.includes("/") ? "score" : "text"}">${status}</div></td>
    <td><time class="submissionTimeChart--dueDate" datetime="${due}">Due</time></td></tr>`;
}
const coursePage = (...rows: string[]) => `<table id="assignments-student-table"><tbody>${rows.join("")}</tbody></table>`;
const accountPage = () =>
  `<a href="/logout">Log Out</a><div id="account-show">${[...names]
    .map(([id, name]) => `<a class="courseBox" href="/courses/${id}"><h3 class="courseBox--shortname">${name}</h3></a>`)
    .join("")}</div>`;

function matches(row: Row, column: string, filter: string): boolean {
  const value = row[column];
  const [, op = "", raw = ""] = /^(\w+)\.(.*)$/s.exec(filter) ?? [];
  if (op === "in") return raw.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(String(value));
  if (op === "eq") return String(value) === raw;
  if (value === null || value === undefined) return false;
  const [a, b] = [Date.parse(String(value)), Date.parse(raw)];
  if (op === "gt") return a > b;
  if (op === "gte") return a >= b;
  if (op === "lte") return a <= b;
  throw new Error(`fake database: unsupported filter ${column}=${filter}`);
}

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.hostname === "www.gradescope.com") {
    if (url.pathname === "/account") return new Response(accountPage());
    const page = pages.get(url.pathname.replace("/courses/", ""));
    return typeof page === "string" ? new Response(page) : new Response("down", { status: 500 });
  }
  if (url.hostname !== "db.test") throw new Error(`unexpected request to ${url.hostname}`);
  const table = url.pathname.replace("/rest/v1/", "");
  const rows = tables.get(table) ?? [];
  tables.set(table, rows);
  const filters = [...url.searchParams].filter(([key]) => !["select", "order", "limit", "offset", "on_conflict", "columns"].includes(key));
  const found = () => rows.filter((row) => filters.every(([column, filter]) => matches(row, column, filter)));
  if (req.method === "GET") return Response.json(found());
  if (req.method === "PATCH") {
    const patch = (await req.json()) as Row;
    for (const row of found()) Object.assign(row, patch);
    return new Response(null, { status: 204 });
  }
  if (req.method === "DELETE") {
    const gone = new Set(found());
    tables.set(table, rows.filter((row) => !gone.has(row)));
    return new Response(null, { status: 204 });
  }
  if (req.method === "POST") {
    for (const row of [(await req.json()) as Row | Row[]].flat()) {
      if (!rows.some((r) => r.user_id === row.user_id && r.item_key === row.item_key && r.kind === row.kind)) {
        rows.push({ id: rows.length + 1, ...row });
      }
    }
    return new Response(null, { status: 201 });
  }
  throw new Error(`fake database: unsupported ${req.method}`);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

beforeEach(() => {
  tables.clear();
  pages.clear();
  names.clear();
  clearGradescopeCache(STUDENT);
  tables.set("polya_gradescope_connections", [
    {
      user_id: STUDENT,
      email: null,
      session_ciphertext: seal(JSON.stringify({ cookies: [], csrf_token: null, saved_at: inDays(0) })),
      password_ciphertext: null,
      key_version: 1,
      verified_at: null,
      last_error: null,
    },
  ]);
  tables.set("polya_courses", [{ id: COURSE, user_id: STUDENT, name: "CS 61B", code: null, created_at: inDays(-60) }]);
});

/** One run of the loop: what it would announce as new or graded. */
async function run(): Promise<string[]> {
  clearGradescopeCache(STUDENT);
  const { assignments, sent } = await loadStudentReminderData(STUDENT, new Date());
  const graded = new Set(sent.filter((row) => row.kind === "graded").map((row) => row.sourceId));
  return assignments
    .filter((a) => a.isNew || (a.score && !graded.has(a.sourceId)))
    .map((a) => `${a.score ? "graded" : "new"} ${a.title}`)
    .sort();
}

describe("a reminder the student asked for", () => {
  const HOUR = 3_600_000;
  const link = checkInLink({ userId: STUDENT, threadId: "imessage:thread", quietStart: 0, quietEnd: 0 });
  async function texted(now: Date): Promise<string[]> {
    const { assignments, sent } = await loadStudentReminderData(STUDENT, now);
    return (selectCheckIns({ links: [link], assignments, sent, now })[0]?.items ?? []).map((item) => `${item.title} ${item.kind}`);
  }
  const hw8 = (due: string) => {
    tables.set("polya_gradescope_connections", []);
    tables.set("polya_sources", [
      { id: HW8, user_id: STUDENT, course_id: COURSE, origin: "canvas_assignment", title: "Homework 8", due_at: due, created_at: inDays(-20) },
    ]);
  };

  it("comes for work due next week", async () => {
    hw8(inDays(7));
    const until = new Date(Date.now() + 2 * HOUR);
    await saveMarks(STUDENT, [`canvas:${HW8}`], "snoozed", until);
    assert.deepEqual(await texted(new Date(until.getTime() - HOUR)), []);
    assert.deepEqual(await texted(new Date(until.getTime() + 60_000)), ["Homework 8 due_soon"]);
  });

  it("doesn't come once it's cancelled, and a finished mark stays", async () => {
    hw8(inDays(7));
    const until = new Date(Date.now() + HOUR);
    await saveMarks(STUDENT, [`canvas:${HW8}`], "snoozed", until);
    await saveMarks(STUDENT, ["canvas:done"], "done", null);
    await clearSnooze(STUDENT, [`canvas:${HW8}`, "canvas:done"]);
    assert.deepEqual(await texted(new Date(until.getTime() + 60_000)), []);
    assert.deepEqual(tables.get("polya_imessage_assignment_marks")?.map((r) => r.item_key), ["canvas:done"]);
  });

  it("comes again after the same kind of text already went out, and leaves other rows alone", async () => {
    hw8(inDays(1.5));
    const row = (id: number, item_key: string, kind: string) => ({ id, user_id: STUDENT, item_key, kind, sent_at: new Date(Date.now() - HOUR).toISOString() });
    tables.set("polya_imessage_reminders", [row(1, `canvas:${HW8}`, "due_soon"), row(2, `canvas:${HW8}`, "new_assignment"), row(3, "canvas:other", "due_soon")]);
    const until = new Date(Date.now() + HOUR);
    await saveMarks(STUDENT, [`canvas:${HW8}`], "snoozed", until);
    await clearDueReminders(STUDENT, [`canvas:${HW8}`]);
    assert.deepEqual(tables.get("polya_imessage_reminders")?.map((r) => r.id), [2, 3]);
    assert.deepEqual(await texted(new Date(until.getTime() + 60_000)), ["Homework 8 due_soon"]);
  });
});

describe("Gradescope baseline, course by course", () => {
  it("gives a course that failed on the first run its baseline when it loads", async () => {
    names.set("1", "CS 61B").set("2", "MATH 53");
    pages.set("1", coursePage(assignmentRow("11", "Homework 1", inDays(6))));
    pages.set("2", null);
    assert.deepEqual(await run(), []);

    pages.set("2", coursePage(assignmentRow("21", "Problem Set 9", inDays(6)), assignmentRow("22", "Problem Set 8", inDays(-3), "9.0 / 10.0")));
    assert.deepEqual(await run(), [], "work that was already there isn't news");

    pages.set("2", coursePage(assignmentRow("21", "Problem Set 9", inDays(6)), assignmentRow("23", "Problem Set 10", inDays(12))));
    assert.deepEqual(await run(), ["new Problem Set 10"]);
  });

  it("gives a course joined later its own baseline", async () => {
    names.set("1", "CS 61B");
    pages.set("1", coursePage(assignmentRow("11", "Homework 1", inDays(6))));
    assert.deepEqual(await run(), []);
    names.set("2", "MATH 53");
    pages.set("2", coursePage(assignmentRow("21", "Problem Set 9", inDays(6))));
    assert.deepEqual(await run(), []);
  });

  it("still announces the first assignment of a course that started out empty", async () => {
    names.set("1", "CS 61B");
    pages.set("1", coursePage());
    assert.deepEqual(await run(), []);
    pages.set("1", coursePage(assignmentRow("11", "Homework 1", inDays(6))));
    assert.deepEqual(await run(), ["new Homework 1"]);
  });

  it("sees a far-off assignment from the start", async () => {
    names.set("1", "CS 61B");
    pages.set("1", coursePage(assignmentRow("11", "Final Project", inDays(90))));
    await run();
    const keys = (tables.get("polya_imessage_reminders") ?? []).map((row) => row.item_key);
    assert.deepEqual(keys, ["gs:1:11", "gs:1:baseline"]);
  });
});

describe("assignments on both Canvas and Gradescope", () => {
  it("doesn't announce the Gradescope copy once the Canvas one is a day old", async () => {
    names.set("1", "CS 61B");
    pages.set("1", coursePage());
    await run();
    pages.set("1", coursePage(assignmentRow("18", "Homework 8", inDays(6))));
    tables.set("polya_sources", [
      { id: HW8, user_id: STUDENT, course_id: COURSE, origin: "canvas_assignment", title: "Homework 8", due_at: inDays(6), created_at: inDays(-0.1) },
    ]);
    assert.deepEqual(await run(), ["new Homework 8"]);

    tables.get("polya_sources")![0]!.created_at = inDays(-2);
    assert.deepEqual(await run(), []);
  });
});

describe("a Gradescope course that doesn't load", () => {
  it("is named, so the list isn't taken for complete", async () => {
    names.set("1", "CS 61B").set("2", "MATH 53");
    pages.set("1", coursePage(assignmentRow("11", "Homework 1", inDays(3))));
    pages.set("2", null);
    const loaded = await loadStudentAssignments(STUDENT, new Date(), new Date(Date.now() + 7 * DAY));
    assert.deepEqual(loaded.items.map((item) => item.title), ["Homework 1"]);
    assert.equal(loaded.gradescope, "connected");
    assert.deepEqual(loaded.unreadCourses, ["MATH 53"]);
  });
});
