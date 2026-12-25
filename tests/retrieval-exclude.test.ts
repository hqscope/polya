import { test } from "node:test";
import assert from "node:assert/strict";

import { retrieve } from "../supabase/functions/_shared/retrieval.ts";
import type { RetrievedUnit } from "../supabase/functions/_shared/retrieval-types.ts";
import { retrievedUnit } from "./helpers/retrieved-unit.ts";

// A material hit whose ordinal neighbor and procedure sibling are solution keys.
// The RPCs already filter hits by role; the expansion reads the table directly.
function fakeClient(expansionRows: RetrievedUnit[], sources: object[] | null = [{ id: "hit-source", title: "Lecture 3", content_role: "material" }]) {
  const hit = retrievedUnit({ unit_id: "hit", source_id: "hit-source", ordinal: 1, procedure_id: "p1" });
  const query = {
    select: () => query,
    eq: () => query,
    or: () => Promise.resolve({ data: expansionRows }),
    in: () => Promise.resolve({ data: expansionRows }),
  };
  const files = { select: () => files, in: () => Promise.resolve(sources ? { data: sources } : { data: null, error: { message: "down" } }) };
  const client = {
    rpc: () => Promise.resolve({ data: [hit] }),
    from: (table: string) => (table === "polya_sources" ? files : query),
  };
  // Minimal structural fake: only the calls retrieve() makes.
  return client as unknown as Parameters<typeof retrieve>[0];
}

test("practice mode: expansion never adds excluded roles", async () => {
  const rows = [
    retrievedUnit({ unit_id: "neighbor-key", ordinal: 2, content_role: "solution_key", score: 0 }),
    retrievedUnit({ unit_id: "sibling-key", ordinal: 3, procedure_id: "p1", content_role: "solution_key", score: 0 }),
    retrievedUnit({ unit_id: "neighbor-ok", source_id: "hit-source", ordinal: 0, score: 0 }),
  ];
  const units = await retrieve(fakeClient(rows), "c1", "bayes rule", ["solution_key"]);
  const ids = units.map((u) => u.unit_id);
  assert.ok(ids.includes("hit"));
  assert.ok(ids.includes("neighbor-ok"));
  assert.ok(!ids.includes("neighbor-key"));
  assert.ok(!ids.includes("sibling-key"));
});

test("other modes: expansion keeps every role", async () => {
  const rows = [retrievedUnit({ unit_id: "neighbor-key", ordinal: 2, content_role: "solution_key", score: 0 })];
  const units = await retrieve(fakeClient(rows), "c1", "bayes rule");
  assert.ok(units.map((u) => u.unit_id).includes("neighbor-key"));
});

test("a file named as a key goes too, though it's tagged as ordinary material", async () => {
  const named = { id: "hit-source", title: "ps4_solutions.pdf", module_name: null, folder_path: null, content_role: "material" };
  assert.deepEqual(await retrieve(fakeClient([], [named]), "c1", "bayes rule", ["solution_key"]), []);
  assert.equal((await retrieve(fakeClient([], [named]), "c1", "bayes rule")).length, 1);
});

test("a key that can't be told apart stops the search", async () => {
  await assert.rejects(retrieve(fakeClient([], null), "c1", "bayes rule", ["solution_key"]));
});
