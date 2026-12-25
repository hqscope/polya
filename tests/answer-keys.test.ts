import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";

import { citedSource } from "../src/lib/cited-source.ts";
import { sourceToCheck } from "../src/lib/citations.ts";
import { searchOtherCourses, searchPassages } from "../src/lib/material-data.ts";
import { passagesFor, type SearchHit } from "../src/lib/mcp/data.ts";
import { searchText, toSearchResult } from "../src/lib/mcp/format.ts";
import { closeKeySources } from "../supabase/functions/_shared/closed-sources.ts";
import { KEY_CHECK_ONLY } from "../supabase/functions/_shared/material-access.ts";
import { ANSWER_KEYS, KEY_FILES, KEY_MODES, KEY_TEXT } from "./helpers/answer-key-table.ts";
import { retrievedUnit } from "./helpers/retrieved-unit.ts";

const ID = "10000000-0000-4000-8000-000000000001";
const COURSE = "10000000-0000-4000-8000-000000000002";
const signal = new AbortController().signal;

/** A database answered by table (or function) name; an Error answers as a failed read. */
function database(rows: Record<string, unknown>) {
  const asked: string[] = [];
  const db = createClient("http://backend.test", "anon", {
    global: {
      fetch: async (input) => {
        const name = new URL(String(input)).pathname.split("/").at(-1)!;
        asked.push(name);
        return rows[name] instanceof Error ? Response.json({ message: "down" }, { status: 500 }) : Response.json(rows[name] ?? []);
      },
    },
    auth: { persistSession: false },
  });
  return { db, asked };
}

for (const mode of KEY_MODES) {
  const expected = ANSWER_KEYS[mode];
  for (const file of KEY_FILES) {
    const source = { id: ID, course_id: COURSE, status: "ready", source_kind: "pdf", origin: "upload_file", storage_path: "x.pdf", ...file };
    const policy = [{ course_id: COURSE, mode }];
    const saved = { n: 1, unit_id: "u1", source_id: ID, title: file.title, unit_type: "chunk", page_start: 3, page_end: 3, t_start_ms: null, t_end_ms: null, snippet: KEY_TEXT };

    test(`${mode}, ${file.title}: what the connector's assistant reads`, async () => {
      const { db } = database({ polya_content_units: [{ id: "u1", content: KEY_TEXT, source }] });
      const { open, passages, closedKeys } = await passagesFor(db, [saved as SearchHit], mode);
      const course = { id: COURSE, name: "Data 100", code: null, term_name: null, import_status: "complete" };
      const result = toSearchResult(course, mode, open, passages, closedKeys);
      const [passage] = result.passages;
      assert.equal(passage?.text.includes(KEY_TEXT) ?? false, expected.read);
      assert.equal(passage?.text.startsWith(KEY_CHECK_ONLY) ?? false, expected.note);
      assert.equal(searchText(result).includes(KEY_CHECK_ONLY), expected.note);
    });

    test(`${mode}, ${file.title}: a citation opened`, async () => {
      const { db, asked } = database({ polya_sources: [source], polya_course_policies: policy, polya_content_units: [{ content: KEY_TEXT }] });
      const cited = await citedSource(db, { sourceId: ID, unitId: "u1", signal });
      assert.equal(cited.state, expected.open ? "open" : "closed");
      assert.equal(asked.includes("polya_content_units"), expected.open);
      assert.equal(JSON.stringify(cited).includes(KEY_TEXT), expected.open);
      assert.equal(JSON.stringify(cited).includes("x.pdf"), expected.open);
    });

    test(`${mode}, ${file.title}: a passage saved with an earlier reply`, async () => {
      const { db } = database({ polya_sources: [source] });
      const [[shown]] = await closeKeySources(db, mode, [[saved]]) as [[typeof saved]];
      if (expected.open) assert.deepEqual(shown, saved);
      else assert.deepEqual(shown, {
        ...saved, unit_id: "", source_id: "", page_start: null, page_end: null, snippet: "", closed: true,
        title: `Answer key, closed in ${mode === "guided" ? "Guided" : "Practice"}`,
      });
    });

    test(`${mode}, ${file.title}: web search`, async () => {
      const { db } = database({
        polya_courses: [{ id: COURSE, name: "Data 100", code: null }],
        polya_course_policies: policy,
        polya_sources: [source],
        polya_search_units_fts: [retrievedUnit({ source_id: ID, title: file.title, content_role: file.content_role, content: KEY_TEXT })],
      });
      const hits = await searchOtherCourses(db, { userId: ID, courseId: "other", query: "slope", signal });
      assert.equal(hits.length > 0, expected.open);
      const inside = await searchPassages(db, { userId: ID, courseId: COURSE, query: "slope", signal });
      assert.equal(JSON.stringify(inside).includes(KEY_TEXT), expected.open);
    });
  }
}

test("other files stay as they were, and files that can't be read show nothing", async () => {
  const lecture = { n: 1, unit_id: "u1", source_id: ID, title: "Chapter 12: Solutions", snippet: "Molarity is" };
  const { db } = database({ polya_sources: [{ id: ID, title: lecture.title, content_role: "material" }] });
  assert.deepEqual(await closeKeySources(db, "guided", [[lecture], null]), [[lecture], []]);
  assert.deepEqual(await closeKeySources(database({ polya_sources: new Error() }).db, "guided", [[lecture]]), [[]]);
});

test("a removed key is still known by the name it was cited by", async () => {
  const [list] = await closeKeySources(database({}).db, "guided", [[{ n: 2, source_id: ID, title: "ps4_solutions.pdf", snippet: KEY_TEXT }]]);
  assert.equal(list![0]!.snippet, "");
});

test("a citation whose study mode can't be read opens nothing", async () => {
  const { db, asked } = database({ polya_sources: [{ ...KEY_FILES[0], course_id: COURSE }], polya_course_policies: new Error() });
  await assert.rejects(citedSource(db, { sourceId: ID, unitId: "u1", signal }));
  assert.equal(asked.includes("polya_content_units"), false);
});

test("an answer is checked against a source the student can open first", () => {
  const source = (n: number, closed?: true) => ({ n, closed }) as Parameters<typeof sourceToCheck>[0] extends readonly (infer S)[] | undefined ? S : never;
  assert.equal(sourceToCheck([source(1, true), source(2)])?.n, 2);
  assert.equal(sourceToCheck([source(1, true)])?.n, 1);
  assert.equal(sourceToCheck(), undefined);
});
