import test from "node:test";
import assert from "node:assert/strict";
import {
  answerIndex, changeSavedAnswer, matchSavedAnswer,
  savedAnswerIds, savedAnswersKey, SAVED_ANSWER_LIMIT,
} from "../src/lib/saved-answers.ts";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = id(1);
const course = id(2);
const thread = { id: id(9), user_id: user, course_id: course, exam_id: null, title: "Vectors" };
const row = { id: id(10), role: "assistant", user_id: user, created_at: "2026-12-01",
  conversation_id: thread.id, content: "Which way does it point? [1]", polya_conversations: thread };
const key = savedAnswersKey(user, course)!;

function memory() {
  const entries = new Map<string, string>();
  return {
    getItem: (name: string) => entries.get(name) ?? null,
    setItem: (name: string, value: string) => { entries.set(name, value); },
    removeItem: (name: string) => { entries.delete(name); },
  };
}

test("local saves keep only IDs and separate accounts and courses", () => {
  const store = memory();
  assert.equal(changeSavedAnswer(store, key, row.id, true), "ok");
  assert.equal(store.getItem(key), JSON.stringify([row.id]));
  assert.equal(store.getItem(savedAnswersKey(id(7), course)!), null);
  assert.equal(store.getItem(savedAnswersKey(user, id(6))!), null);
  assert.equal(savedAnswersKey("", course), null);
  assert.equal(savedAnswersKey(user, "bad"), null);
  assert.equal(changeSavedAnswer(store, null, row.id, true), "unavailable");
  assert.equal(changeSavedAnswer(store, key, "not-a-message", true), "unavailable");
});

test("edits merge across tabs with newest first, idempotent saves and removals", () => {
  const store = memory();
  for (const n of [10, 11, 10, 12]) changeSavedAnswer(store, key, id(n), true);
  assert.deepEqual(savedAnswerIds(store.getItem(key)), [id(12), id(11), id(10)]);
  for (const n of [11, 11, 12]) changeSavedAnswer(store, key, id(n), false);
  assert.deepEqual(savedAnswerIds(store.getItem(key)), [id(10)]);
  changeSavedAnswer(store, key, id(10), false);
  assert.equal(store.getItem(key), null);
});

test("a full list never silently evicts an answer", () => {
  const store = memory();
  const full = Array.from({ length: SAVED_ANSWER_LIMIT }, (_, i) => id(i));
  store.setItem(key, JSON.stringify(full));
  assert.equal(changeSavedAnswer(store, key, id(999), true), "full");
  assert.deepEqual(savedAnswerIds(store.getItem(key)), full);
  assert.equal(changeSavedAnswer(store, key, id(0), false), "ok");
  assert.equal(changeSavedAnswer(store, key, id(999), true), "ok");
  assert.deepEqual(savedAnswerIds(store.getItem(key)), [id(999), ...full.slice(1)]);
});

test("damaged data never becomes a link or an unrestricted query", () => {
  assert.deepEqual(savedAnswerIds(null), []);
  for (const raw of ["", "{", "null", "false", "{}", JSON.stringify([{}, 6, "invalid", null])]) {
    assert.deepEqual(savedAnswerIds(raw), []);
  }
  assert.deepEqual(savedAnswerIds(JSON.stringify([row, row.id, row.id, "/other"])), [row.id]);
  assert.equal(savedAnswerIds(JSON.stringify(Array.from({ length: 230 }, (_, i) => id(i)))).length, SAVED_ANSWER_LIMIT);
});

test("blocked reads and quota failures are reported without claiming a save", () => {
  const blocked = () => { throw new Error("blocked"); };
  const store = memory();
  for (const keyName of ["getItem", "setItem"]) {
    assert.equal(changeSavedAnswer({ ...store, [keyName]: blocked }, key, row.id, true), "unavailable");
  }
  changeSavedAnswer(store, key, row.id, true);
  assert.equal(changeSavedAnswer({ ...store, removeItem: blocked }, key, row.id, false), "unavailable");
  assert.deepEqual(savedAnswerIds(store.getItem(key)), [row.id]);
});

test("only saved assistant replies in the signed-in regular course thread can appear", () => {
  assert.deepEqual(matchSavedAnswer({ ...row, meta: { photos: true } }, user, course), {
    id: row.id, thread: thread.id, title: thread.title, content: row.content, created: row.created_at,
  });
  for (const invalid of [null, [], {}, { ...row, user_id: id(3) }, { ...row, role: "user" },
    { ...row, content: null }, { ...row, conversation_id: id(8) }, { ...row, id: "../app" }]) {
    assert.equal(matchSavedAnswer(invalid, user, course), null);
  }
  for (const joined of [null, [], {}, { ...thread, exam_id: id(7) }, { ...thread, user_id: id(3) },
    { ...thread, course_id: id(5) }, { ...thread, id: id(8) }]) {
    assert.equal(matchSavedAnswer({ ...row, polya_conversations: joined }, user, course), null);
  }
});

test("a jump selects the exact assistant row, never the question, a stream or another conversation", () => {
  const turns = [row, { id: id(11), role: "user" }, { ...row, id: id(12) }, { role: "assistant" }];
  assert.equal(answerIndex(turns, row.id), 0);
  assert.equal(answerIndex(turns, id(12)), 2);
  assert.equal(answerIndex(turns, id(11)), null);
  assert.equal(answerIndex(turns, id(13)), null);
  assert.equal(answerIndex(turns), null);
});
