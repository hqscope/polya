import assert from "node:assert/strict";
import { test } from "node:test";

import { foundReadings } from "../src/lib/citations.ts";
import { materialNoun } from "../src/lib/materials.ts";
import type { TutorSource } from "../src/lib/sse.ts";

const source = (n: number, source_id: string, page: number | null = null): TutorSource => ({
  n, source_id, unit_id: "u" + n, title: "File " + source_id, unit_type: "chunk",
  page_start: page, page_end: page, t_start_ms: null, t_end_ms: null, snippet: "",
});

test("the first three files are listed once each, at their best passage, in the order found", () => {
  const found = foundReadings([source(1, "a", 3), source(2, "a", 7), source(3, "b"), source(4, "c", 1), source(5, "d", 1)]);
  assert.deepEqual(found.map((s) => s.n), [1, 3, 4]);
  assert.deepEqual(foundReadings([]), []);
});

const file = (title: string, fields = {}) => ({
  id: "1", title, status: "ready", source_kind: "pdf", origin: "upload_file", module_name: null, folder_path: null, content_role: "material", ...fields,
});

test("an attached file is called what it is", () => {
  assert.equal(materialNoun(file("Problem Set 3")), "Homework");
  assert.equal(materialNoun(file("Lecture 7 slides")), "Lecture");
  assert.equal(materialNoun(file("Midterm 1 practice")), "Practice exam");
  assert.equal(materialNoun(file("Chapter 4 reading")), "Reading");
  assert.equal(materialNoun(file("scan0012")), "File");
});
