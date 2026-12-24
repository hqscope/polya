import test from "node:test";
import assert from "node:assert/strict";
import { advanceRecall, recallDeck, recallRound, ROUND_SIZE } from "../src/lib/saved-recall.ts";
import { matchSavedAnswer, type SavedAnswer } from "../src/lib/saved-answers.ts";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = id(1);
const course = id(2);
const thread = { id: id(3), user_id: user, course_id: course, exam_id: null, title: "Vectors" };
const reply = { id: id(4), role: "assistant", user_id: user, created_at: "2026-12-01",
  conversation_id: thread.id, content: "Which way does it point? [1]", polya_conversations: thread };

test("only readable, matching saved explanations can enter a recall round", () => {
  const answers = new Map<string, SavedAnswer>();
  for (const row of [
    reply,
    { ...reply, id: id(5), user_id: id(99) },
    { ...reply, id: id(6), polya_conversations: { ...thread, course_id: id(99) } },
    { ...reply, id: id(7), polya_conversations: { ...thread, exam_id: id(99) } },
    { ...reply, id: id(8), role: "user" },
    { ...reply, id: id(9), content: "  \n" },
    { ...reply, id: id(10) },
  ]) {
    const answer = matchSavedAnswer(row, user, course);
    if (answer) answers.set(answer.id, answer);
  }
  const matches = [4, 5, 6, 7, 8, 9, 11, 4].map(id);
  assert.deepEqual(recallDeck(matches, answers), [id(4)]);
  assert.deepEqual(recallDeck([], answers), []);
  assert.deepEqual(recallDeck(matches, new Map()), []);
});

test("the first pass favors different conversations, then keeps the remaining replies in order", () => {
  const answers = new Map<string, SavedAnswer>();
  for (const [i, group] of [1, 1, 2, 3, 2, 4, 5].entries()) {
    answers.set(id(i), { id: id(i), title: null, thread: id(group), content: "Reply", created: "2026-12-01" });
  }
  const deck = recallDeck([...answers.keys()], answers);
  assert.deepEqual(deck, [0, 2, 3, 5, 6, 1, 4].map(id));
  assert.deepEqual(recallRound(deck).cards, deck.slice(0, ROUND_SIZE));
});

test("ratings cannot skip a reveal or spill onto the next card on double click", () => {
  const start = recallRound([id(1), id(2)]);
  for (const action of ["again", "got-it", "repeat", "next"] as const) {
    assert.equal(advanceRecall(start, action), start);
  }
  const revealed = advanceRecall(start, "reveal");
  const second = advanceRecall(revealed, "again");
  assert.equal(second.index, 1);
  assert.equal(second.revealed, false);
  assert.deepEqual(second.missed, [id(1)]);
  assert.equal(advanceRecall(second, "again"), second);
  assert.equal(advanceRecall(second, "repeat"), second);
  assert.equal(start.index, 0);
});

test("retry rounds cover only misses and preserve the next batch", () => {
  const cards = Array.from({ length: 7 }, (_, i) => id(i));
  let round = recallRound(cards);
  for (let i = 0; i < ROUND_SIZE; i++) {
    round = advanceRecall(advanceRecall(round, "reveal"), i % 2 ? "again" : "got-it");
  }
  assert.deepEqual(round.missed, [id(1), id(3)]);
  assert.equal(advanceRecall(round, "reveal"), round);
  const retry = advanceRecall(round, "repeat");
  assert.deepEqual(retry.cards, [id(1), id(3)]);
  assert.deepEqual(retry.missed, []);
  assert.equal(retry.index, 0);
  assert.equal(retry.revealed, false);
  round = advanceRecall(advanceRecall(retry, "reveal"), "got-it");
  round = advanceRecall(advanceRecall(round, "reveal"), "got-it");
  assert.equal(advanceRecall(round, "repeat"), round);
  const next = advanceRecall(round, "next");
  assert.deepEqual(next.cards, [id(5), id(6)]);
  assert.deepEqual(next.remaining, []);
});
