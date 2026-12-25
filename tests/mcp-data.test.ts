import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getCourse, getMode, passagesFor, ToolError, type SearchHit } from "../src/lib/mcp/data.ts";

// A database whose single-row read always answers with `result`.
function db(result: { data: unknown; error: unknown }): SupabaseClient {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => result };
  return { from: () => query } as unknown as SupabaseClient;
}

const failure = { message: "canceling statement due to statement timeout", code: "57014" };

test("a study mode that can't be read stops the tool instead of loosening to Guided", async () => {
  await assert.rejects(getMode(db({ data: null, error: failure }), "c"), (err) => {
    assert.ok(err instanceof ToolError);
    assert.match(err.message, /study mode/);
    return true;
  });
});

test("a course with no saved mode is Guided, and a saved mode is kept", async () => {
  assert.equal(await getMode(db({ data: null, error: null }), "c"), "guided");
  assert.equal(await getMode(db({ data: { mode: "practice" }, error: null }), "c"), "practice");
});

test("a failed course read isn't reported as a course the student doesn't have", async () => {
  await assert.rejects(getCourse(db({ data: null, error: failure }), "c"), /Try again/);
  await assert.rejects(getCourse(db({ data: null, error: null }), "c"), /isn't in your Polya account/);
  // A made-up course handle isn't a uuid; the database rejects it.
  await assert.rejects(getCourse(db({ data: null, error: { code: "22P02" } }), "c"), /isn't in your Polya account/);
});

const hits = ["lecture", "tagged-key", "named-key"].map((unit_id, i) => ({ unit_id, n: i + 1, title: unit_id, snippet: `snippet ${unit_id}` }) as SearchHit);
const unit = (id: string, title: string, content_role: string) => ({
  id,
  content: `text ${id}`,
  source: { status: "ready", title, module_name: null, folder_path: null, content_role },
});

function unitsDb(result: { data: unknown; error: unknown }): SupabaseClient {
  return { from: () => ({ select: () => ({ in: async () => result }) }) } as unknown as SupabaseClient;
}
const units = [unit("lecture", "Lecture 7", "material"), unit("tagged-key", "PS4", "solution_key"), unit("named-key", "ps4_solutions.pdf", "material")];

test("answer keys reach the connector in every mode but Practice, marked where the student can't open them", async () => {
  const practice = await passagesFor(unitsDb({ data: units, error: null }), hits, "practice");
  assert.deepEqual(practice.open.map((hit) => hit.unit_id), ["lecture"]);
  assert.deepEqual([...practice.passages.keys()], ["lecture"]);
  const guided = await passagesFor(unitsDb({ data: units, error: null }), hits, "guided");
  assert.equal(guided.open.length, 3);
  assert.deepEqual([...guided.closedKeys], ["tagged-key", "named-key"]);
  for (const mode of ["open", "review"] as const) {
    const all = await passagesFor(unitsDb({ data: units, error: null }), hits, mode);
    assert.deepEqual([all.open.length, all.closedKeys.size], [3, 0], mode);
  }
});

test("a passage that can't be checked is left out, and a failed check stops the search", async () => {
  assert.deepEqual((await passagesFor(unitsDb({ data: [], error: null }), hits, "guided")).open, []);
  await assert.rejects(passagesFor(unitsDb({ data: null, error: failure }), hits, "guided"), ToolError);
});
