import assert from "node:assert/strict";
import test from "node:test";
import { citationExcerpt, passageFocus } from "../src/lib/citation-reader.ts";

test("excerpt offsets select the original text, even after a non-BMP character", () => {
  const text = "🌐 The rule\nis x². More context.";
  const excerpt = citationExcerpt(text, "  The rule\nis x². ");
  assert.ok(excerpt);
  assert.equal(text.slice(excerpt.start, excerpt.end), "The rule\nis x².");
  assert.deepEqual(citationExcerpt(text, text), { start: 0, end: text.length });
});

test("changed, blank, differently cased and ambiguous excerpts have no invented location", () => {
  for (const snippet of ["Changed", "  ", "", "MEAN", "mean"]) {
    assert.equal(citationExcerpt("mean square mean", snippet), null);
  }
  assert.equal(citationExcerpt("aaaa", "aaa"), null);
});

test("finding a formula navigates only this passage and clearing returns to its excerpt", () => {
  const formula = "P(A|B) + (x+1)^2";
  const body = "📖 Start. " + formula + " and another P(A|B)\n+ (x+1)^2.";
  const { count, highlight, excerpt } = passageFocus(body, "Start.", formula, 1);
  assert.equal(count, 2);
  assert.ok(highlight);
  assert.equal(body.slice(highlight.start, highlight.end), "P(A|B)\n+ (x+1)^2");
  assert.deepEqual(passageFocus(body, "Start.", " ", 0).highlight, excerpt);
  assert.equal(passageFocus(body, "Start.", ".*", 0).highlight, null);
  assert.equal(passageFocus(body, "missing", formula, 2).highlight, null);
});
