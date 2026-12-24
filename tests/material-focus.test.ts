import { test } from "node:test";
import assert from "node:assert/strict";
import { focusedEvidence, isRecordId, materialTerms, parseFocus } from "../supabase/functions/_shared/material-focus.ts";
import type { RetrievedUnit } from "../supabase/functions/_shared/retrieval-types.ts";
import { describeChatFailure } from "../src/lib/chat-failure.ts";

const source_id = "11111111-1111-4111-8111-111111111111";
const unit_id = "22222222-2222-4222-8222-222222222222";
const unit = (n: number, patch: Partial<RetrievedUnit> = {}): RetrievedUnit => ({
  source_id, unit_id: n === 3 ? unit_id : String(n), content: "A sample passage " + n, heading_path: "Chapter 1",
  content_role: "material", title: null, ordinal: n, score: 0, unit_type: "chunk",
  page_start: n, page_end: n, t_start_ms: null, t_end_ms: null, procedure_id: null, step_number: null,
  ...patch,
});

test("accept just the two IDs without accepting client-provided source text, roles or scope", () => {
  assert.deepEqual(parseFocus({ source_id, unit_id }), { source_id, unit_id });
  assert.deepEqual(parseFocus({ source_id }), { source_id });
  for (const bad of [null, [source_id], { unit_id }, { source_id: "wrong" }, { source_id, unit_id: null },
    { source_id, title: "added" }, { source_id, mode: "review" }, { source_id, unit_id: [unit_id] }]) {
    assert.equal(parseFocus(bad), null);
  }
  assert.ok(!isRecordId([source_id, source_id]));
});

test("a specific passage comes first with its neighbors even when keywords match elsewhere", () => {
  const context = Array.from({ length: 8 }, (_, i) => unit(i));
  const result = focusedEvidence({ source_id, unit_id }, "Notes", "guided", [unit(32), unit(4), unit(32)], context);
  assert.deepEqual(result.map((u) => u.ordinal), [3, 2, 4, 32, 1, 5, 0, 6]);
  assert.ok(result.every((row) => row.title === "Notes"));
  assert.equal(new Set(result.map((u) => u.unit_id)).size, result.length);
  assert.equal(focusedEvidence({ source_id, unit_id }, "Notes", "guided", [unit(32)], []).length, 0);
});

test("only readable roles, the selected source, and valid passages reach the tutor", () => {
  const key = unit(3, { content_role: "solution_key" });
  const rows = [unit(1, { source_id: "wrong" }), key, unit(2, { content: " " }), unit(5), unit(9, { unit_type: "procedure" })];
  for (const mode of ["practice", "guided", "unknown"]) {
    assert.deepEqual(focusedEvidence({ source_id }, "Notes", mode, rows, rows).map((row) => row.ordinal), [5]);
    assert.deepEqual(focusedEvidence({ source_id, unit_id }, "Notes", mode, rows, rows), []);
  }
  for (const mode of ["review", "open"]) {
    assert.deepEqual(focusedEvidence({ source_id }, "Notes", mode, rows, rows).map((row) => row.ordinal), [3, 5]);
  }
});

test("reading search limits repeated words and ignores websearch operators", () => {
  assert.equal(materialTerms("What does the curve explain? Curve OR slope - 'slope'"), "curve OR slope");
  assert.equal(materialTerms("what does this explain?"), "");
  assert.equal(materialTerms(Array.from({ length: 30 }, (_, n) => "topic" + n).join(" ")).split(" OR ").length, 10);
});

test("missing readings cannot be retried silently against an entire course", () => {
  const failure = describeChatFailure({ code: "material_unavailable", questionInBox: true });
  assert.equal(failure.canRetry, false);
  assert.match(failure.message, /Materials/);
});
