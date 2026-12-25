import { test } from "node:test";
import assert from "node:assert/strict";

import type { TopicRow } from "../src/lib/study.ts";
import { addTopic, movedPositions, placeTopics, removeTopic, renameTopic } from "../src/lib/topic-edits.ts";

const topic = (id: string, position: number): TopicRow => ({
  id, position, title: id, summary: null, key_formulas: [], source_ids: [], origin: "student",
});
const list = [topic("a", 0), topic("b", 1), topic("c", 2)];
const show = (topics: TopicRow[]) => topics.map((t) => t.title).join();

test("a rename and a move that finish in either order both stay", () => {
  const rename = renameTopic("b", "B");
  const move = placeTopics({ b: 0, a: 1 });
  assert.equal(show(rename(move(list))), "B,a,c");
  assert.equal(show(move(rename(list))), "B,a,c");
  // The same move sent twice lands once, as it does in the database.
  assert.equal(show(move(move(list))), "b,a,c");
});

test("a removed topic doesn't come back when another edit finishes later", () => {
  assert.equal(show(renameTopic("b", "B")(removeTopic("b")(list))), "a,c");
  assert.equal(show(placeTopics({ b: 0, a: 1 })(removeTopic("b")(list))), "a,c");
  assert.equal(show(addTopic(topic("d", 3))(removeTopic("a")(list))), "b,c,d");
});

test("moves made one after another keep every position different", () => {
  const down = placeTopics(movedPositions(list, "a", 1)!)(list);
  const up = placeTopics(movedPositions(down, "c", -1)!)(down);
  assert.equal(show(up), "b,c,a");
  assert.deepEqual(up.map((t) => t.position), [0, 1, 2]);
});

test("topics sharing a position can be moved apart", () => {
  const shared = [topic("a", 1), topic("b", 1), topic("c", 2)];
  assert.equal(show(placeTopics(movedPositions(shared, "a", 1)!)(shared)), "b,a,c");
});

test("the ends of the list and a removed topic don't move", () => {
  assert.equal(movedPositions(list, "a", -1), null);
  assert.equal(movedPositions(list, "c", 1), null);
  assert.equal(movedPositions(list, "gone", 1), null);
});
