import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BLANK_SKETCH, exportSize, hasDrawing, sketchReturned, sketchSent, visibleStrokes, type Sketch, type Stroke,
} from "../src/lib/sketch.ts";
import { CHAT_IMAGE_MAX_EDGE } from "../supabase/functions/_shared/chat-images.ts";

const line: Stroke = { tool: "pen", points: [[0, 0], [10, 10]] };
const rub: Stroke = { tool: "eraser", points: [[0, 0]] };
const drawn = (marks: Sketch["marks"], path?: string): Sketch =>
  ({ ...BLANK_SKETCH, marks, paper: { width: 300, height: 400 }, added: path ? { path, marks, grid: false } : null });

test("clearing hides what came before it, and undoing the clear brings it back", () => {
  assert.deepEqual(visibleStrokes([line, "clear", rub, line]), [rub, line]);
  assert.deepEqual(visibleStrokes([line, "clear"].slice(0, -1) as Sketch["marks"]), [line]);
});

test("only pen strokes count as a drawing", () => {
  assert.equal(hasDrawing(drawn([])), false);
  assert.equal(hasDrawing(drawn([rub])), false);
  assert.equal(hasDrawing(drawn([line, "clear"])), false);
  assert.equal(hasDrawing(drawn([line, rub])), true);
});

test("a sketch leaves the pad once it is sent and comes back if the message fails", () => {
  const draft = drawn([line], "a.jpg");
  const sent = sketchSent({ draft, sent: null }, ["a.jpg"]);
  assert.deepEqual(sent.draft, BLANK_SKETCH);
  assert.deepEqual(sketchReturned(sent, ["a.jpg"]), { draft, sent: null });
});

test("sending other photos leaves the sketch alone", () => {
  const pad = { draft: drawn([line], "a.jpg"), sent: null };
  assert.equal(sketchSent(pad, ["b.jpg"]), pad);
  assert.equal(sketchReturned(pad, ["b.jpg"]), pad);
});

test("changes made after a sketch was added stay in the pad when the older version is sent", () => {
  const edited = { ...drawn([line], "a.jpg"), marks: [line, line] };
  assert.deepEqual(sketchSent({ draft: edited, sent: null }, ["a.jpg"]).draft, { ...edited, added: null });
});

test("a failed message never replaces a newer drawing", () => {
  const newer = drawn([line, line]);
  const pad = { draft: newer, sent: drawn([line], "a.jpg") };
  assert.equal(sketchReturned(pad, ["a.jpg"]).draft, newer);
});

test("a sketch is exported at the photo size limit and keeps its shape", () => {
  assert.deepEqual(exportSize({ width: 300, height: 400 }), { width: CHAT_IMAGE_MAX_EDGE * 0.75, height: CHAT_IMAGE_MAX_EDGE });
  assert.equal(exportSize({ width: 3000, height: 1500 }).width, CHAT_IMAGE_MAX_EDGE);
});
