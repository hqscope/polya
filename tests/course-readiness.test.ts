import assert from "node:assert/strict";
import test from "node:test";
import { availableMaterialStatus, courseReadiness, initialMaterialStatus } from "../src/lib/course-readiness.ts";

const row = { course_id: "biology", ready: 5, in_progress: 3, total: 10 };
const empty = { ready: 0, working: 0, attention: 0 };

test("aggregate counts stay with the course the student opened", () => {
  const read = courseReadiness({ error: null, count: 2, data: [
    row, { course_id: "history", ready: 0, in_progress: 2, total: 2 },
  ] });
  assert.deepEqual(read("biology"), { ready: 5, working: 3, attention: 2 });
  assert.deepEqual(read("history"), { ...empty, working: 2 });
  assert.deepEqual(read("math"), empty);
  assert.deepEqual(courseReadiness({ error: null, data: [] })("biology"), empty);
});

test("a failed or partial query cannot masquerade as an empty library", () => {
  assert.equal(courseReadiness({ error: "offline", data: [row] })("biology"), null);
  assert.equal(courseReadiness({ error: null, data: null })("biology"), null);
  const partial = courseReadiness({ error: null, count: 2, data: [row] });
  assert.equal(partial("missing"), null);
  assert.deepEqual(partial("biology"), { ready: 5, working: 3, attention: 2 });
});

test("reject conflicting counts without changing other courses", () => {
  for (const bad of [{ total: 4 }, { ready: -1 }, { in_progress: 1.1 }, { total: Infinity }, { ready: NaN }]) {
    assert.equal(courseReadiness({ data: [{ ...row, ...bad }], error: null })("biology"), null);
  }
  const read = courseReadiness({ data: [row, row, { ...row, course_id: "other" }], error: null });
  assert.equal(read("biology"), null);
  assert.equal(read("other")?.ready, 5);
});

test("filter links match the library status of each item", () => {
  for (const status of ["queued", "fetching", "parsing", "embedding"]) {
    assert.equal(availableMaterialStatus(initialMaterialStatus("working"), [{ status }]), "working");
  }
  for (const status of ["failed", "needs_ocr", "skipped"]) {
    assert.equal(availableMaterialStatus(initialMaterialStatus("attention"), [{ status }]), "attention");
  }
  assert.equal(availableMaterialStatus(initialMaterialStatus("ready"), [{ status: "ready" }]), "ready");
});

test("outdated and unrecognized links fall back to the current library", () => {
  const nowReady = [{ status: "ready" }];
  for (const status of [undefined, "working", "attention", "saved", "toString", ["ready", "working"]]) {
    assert.equal(availableMaterialStatus(initialMaterialStatus(status), nowReady), "all");
  }
  assert.equal(availableMaterialStatus("ready", []), "all");
  assert.equal(availableMaterialStatus("saved", []), "saved");
});

test("a new copy of a file being read shows as work under way, not as another file or a broken count", () => {
  const read = (counts: object) => courseReadiness({ error: null, data: [{ ...row, ...counts }] })("biology");
  assert.deepEqual(read({ total: 3, ready: 3, in_progress: 1 }), { ready: 3, working: 1, attention: 0 });
  assert.deepEqual(read({ total: 1, ready: 1, in_progress: 2 }), { ready: 1, working: 2, attention: 0 });
});
