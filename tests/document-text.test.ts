import assert from "node:assert/strict";
import { test } from "node:test";

import { documentChunks, MAX_DOCUMENT_CHARS, parseDocument } from "../supabase/functions/_shared/document-text.ts";
import { sectionOf } from "../supabase/functions/_shared/source-labels.ts";
import { isDocumentText, uploadSpecFor } from "../supabase/functions/_shared/upload-checks.ts";

test("passages keep the slide they came from and claim no page", () => {
  const sections = [{ label: "Slide 4: Bayes rule", text: "Bayes rule\n\n" + "Priors matter. ".repeat(400) }, { label: "", text: "Loose text" }];
  const chunks = documentChunks("Week 2", parseDocument(JSON.stringify({ sections }))!);
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every((chunk) => chunk.pageStart === null && chunk.pageEnd === null));
  assert.equal(sectionOf("Week 2", chunks[0]!.heading), "Slide 4: Bayes rule");
  assert.equal(sectionOf("Week 2", chunks.at(-1)!.heading), null);
  assert.equal(sectionOf("Another file", chunks[0]!.heading), null);
});

test("only the browser's own shape is accepted", () => {
  for (const bad of ["", "[]", "{}", '{"sections":[]}', '{"sections":[{"text":"x"}]}', '{"sections":[{"label":"a","text":""}]}',
    JSON.stringify({ sections: [{ label: "x".repeat(101), text: "x" }] }),
    JSON.stringify({ sections: [{ label: "", text: "x".repeat(MAX_DOCUMENT_CHARS + 1) }] })]) {
    assert.equal(parseDocument(bad), null, bad.slice(0, 40));
  }
});

test("a document's text isn't mistaken for a lecture recording", () => {
  const { origin, sourceKind, ext } = uploadSpecFor("document")!;
  assert.equal(ext, "json");
  assert.equal(isDocumentText({ origin, source_kind: sourceKind }), true);
  const transcript = uploadSpecFor("transcript_json")!;
  assert.equal(isDocumentText({ origin: transcript.origin, source_kind: transcript.sourceKind }), false);
});
