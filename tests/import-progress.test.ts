import { test } from "node:test";
import assert from "node:assert/strict";

import { importPending, type ImportProgress } from "../src/lib/types.ts";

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
