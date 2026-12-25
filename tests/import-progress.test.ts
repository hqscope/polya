import { test } from "node:test";
import assert from "node:assert/strict";

import { importPaused, importPending, type ImportProgress } from "../src/lib/types.ts";

function progress(p: Partial<ImportProgress>): ImportProgress {
  return {
    total: 0,
    queued: 0,
    fetching: 0,
    parsing: 0,
    embedding: 0,
    ready: 0,
    failed: 0,
    skipped: 0,
    needs_ocr: 0,
    ...p,
  };
}

test("importPending counts only the non-terminal (still-working) states", () => {
  assert.equal(
    importPending(progress({ queued: 2, fetching: 1, parsing: 3, embedding: 1, ready: 5 })),
    7,
  );
  // ready/failed/skipped/needs_ocr are terminal — nothing left to do.
  assert.equal(importPending(progress({ ready: 5, failed: 2, skipped: 1, needs_ocr: 1 })), 0);
});

test("an import is paused when everything left in it is waiting, or nothing is working on it", () => {
  const course = (p: Partial<ImportProgress>) => ({ course_id: "c", name: "Chem", progress: progress(p) });
  const status = (worker_alive: boolean, ...courses: Partial<ImportProgress>[]) => ({ worker_alive, courses: courses.map(course) });
  assert.equal(importPaused(status(true, { queued: 2, waiting: 2 })), true);
  assert.equal(importPaused(status(true, { queued: 2, waiting: 1 })), false);
  assert.equal(importPaused(status(true, { queued: 2, waiting: 2 }, { parsing: 1 })), false);
  assert.equal(importPaused(status(false, { queued: 1 })), true);
  assert.equal(importPaused(status(true, { queued: 1 })), false);
  // Its files are still being listed.
  assert.equal(importPaused(status(true, {})), false);
});
