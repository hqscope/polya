import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getCourse, getMode, ToolError } from "../src/lib/mcp/data.ts";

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
