// Contract test: drive the real CanvasClient against recorded, real-shaped
// Canvas payloads (fixtures/canvas-api) via a stubbed fetch. Pins the
// client↔payload contract without a network or database.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

import { CanvasClient } from "../supabase/functions/_shared/canvas.ts";
import { defaultState, routeCanvas, type MockCanvasState } from "./helpers/mock-canvas.ts";

const BASE = "https://canvas.school.edu";
const COURSE = "1549777";

let state: MockCanvasState;
const realFetch = globalThis.fetch;

beforeEach(() => {
  state = defaultState();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("Authorization");
    if (!auth?.startsWith("Bearer ")) {
      return Promise.resolve(new Response("unauthorized", { status: 401 }));
    }
    const routed = routeCanvas(url.pathname + url.search, BASE, state);
    if (!routed) return Promise.resolve(new Response("not found", { status: 404 }));
    return Promise.resolve(
      new Response(routed.body as BodyInit, {
        status: routed.status,
        headers: { "Content-Type": routed.contentType, ...routed.headers },
      }),
    );
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function client(): CanvasClient {
  return new CanvasClient(BASE, "test-token");
}

test("listFiles follows Link pagination and marks the PDFs, with folder paths", async () => {
  const files = await client().listFiles(COURSE);
  assert.deepEqual(files.filter((f) => f.isPdf).map((f) => f.fileId).sort(), ["98765", "98767"]);
  assert.ok(files.some((f) => !f.isPdf), "the rest are kept, to name them to the student");
  const lecture = files.find((f) => f.fileId === "98765")!;
  assert.equal(lecture.title, "lecture-7-respiration");
  assert.equal(lecture.folderPath, "Lectures");
  assert.equal(lecture.moduleName, "Unit 3 — Cellular Respiration");
  assert.equal(lecture.updatedAt, "2026-07-01T12:00:00Z");
});

test("listPages drops unpublished pages; listAssignments carries due_at", async () => {
  const pages = await client().listPages(COURSE);
  assert.deepEqual(pages.map((p) => p.urlSlug), ["week-6-overview"]);
  assert.equal(pages[0]!.updatedAt, "2026-07-03T08:00:00Z");

  const assignments = await client().listAssignments(COURSE);
  assert.equal(assignments.length, 2);
  assert.equal(assignments[0]!.dueAt, "2026-08-05T06:59:00Z");
  assert.equal(assignments[1]!.descriptionHtml, null);
});

test("listModuleItems recovers module-only pages and files", async () => {
  const items = await client().listModuleItems(COURSE);
  const pageSlugs = items.filter((i) => i.type === "Page").map((i) => i.pageUrl);
  assert.deepEqual(pageSlugs, ["week-6-overview", "module-only-page"]);
  const file = items.find((i) => i.type === "File");
  assert.equal(file?.fileId, "98765");
});

test("getCourseSyllabusText strips the syllabus HTML", async () => {
  const text = await client().getCourseSyllabusText(COURSE);
  assert.match(text ?? "", /Weekly labs are due Fridays/);
  assert.doesNotMatch(text ?? "", /<h2>/);
});
