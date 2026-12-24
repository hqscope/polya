import assert from "node:assert/strict";
import test from "node:test";
import {
  conversationPinsKey, historyRow, matchingThreads, pinnedThreads, setThreadPin,
} from "../src/lib/conversation-history.ts";

const user = "10000000-0000-4000-8000-000000000001";
const course = "20000000-0000-4000-8000-000000000002";
const a = "30000000-0000-4000-8000-00000000000a";
const b = "30000000-0000-4000-8000-00000000000b";
const now = new Date(2026, 2, 9, 0, 15);
const sample = { id: a, user_id: user, course_id: course, title: "  Week 05  graphs ", exam_id: null,
  last_message_at: now.toISOString() };

function row(id: string, daysAgo: number, title = sample.title) {
  const date = new Date(2026, 2, 9 - daysAgo, 23, 55);
  const entry = historyRow({ ...sample, id, title, last_message_at: date.toISOString() }, user, course, now);
  assert.ok(entry);
  return entry;
}

test("pins are scoped to one viewer and course and contain only record IDs", () => {
  const key = conversationPinsKey(user, course);
  assert.ok(key);
  assert.notEqual(key, conversationPinsKey(a, course));
  assert.notEqual(key, conversationPinsKey(user, b));
  assert.equal(conversationPinsKey("?", course), null);
  assert.equal(conversationPinsKey(user, "bad"), null);
  assert.deepEqual(pinnedThreads(JSON.stringify([a, a.toUpperCase(), { title: "leak" }, "bad", b])), new Set([a, b]));
  for (const raw of [null, "broken", "42", "{}", '["not a thread"]']) assert.deepEqual(pinnedThreads(raw), new Set());
});

test("explicit changes merge the latest storage and removing the last pin clears the key", () => {
  const contents = new Map<string, string>();
  const store = {
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => { contents.set(key, value); },
    removeItem: (key: string) => { contents.delete(key); },
  };
  const key = conversationPinsKey(user, course)!;
  setThreadPin(store, key, a, true);
  assert.equal(contents.get(key), JSON.stringify([a]));
  store.setItem(key, JSON.stringify([a, b, sample]));
  assert.deepEqual(setThreadPin(store, key, a, false), new Set([b]));
  assert.deepEqual(setThreadPin(store, key, a, false), new Set([b]));
  assert.equal(contents.get(key), JSON.stringify([b]));
  assert.throws(() => setThreadPin(store, key, "title", true));
  setThreadPin(store, key, b, false);
  assert.equal(contents.size, 0);
});

test("history rejects other viewers, other courses, exam chats and malformed thread links", () => {
  for (const patch of [{ user_id: b }, { course_id: b }, { exam_id: b }, { exam_id: undefined },
    { id: a + "&different" }, { id: 2 }, { last_message_at: null }, { last_message_at: "broken" }]) {
    assert.equal(historyRow({ ...sample, ...patch }, user, course, now), null);
  }
  assert.equal(historyRow(sample, user, course, now)?.title, "Week 05 graphs");
  assert.equal(historyRow({ ...sample, title: null }, user, course, now)?.title, "Conversation");
});

test("filter by last local calendar date, including midnight, clock changes and month boundaries", () => {
  const rows = [0, 1, 6, 7, 29, 30].map((days) => row(a, days));
  const ages = (filter: string) => matchingThreads(rows, "", filter, new Set()).map((item) => item.age);
  assert.equal(rows[0].section, "Today");
  assert.equal(rows[1].section, "Yesterday");
  assert.ok(rows[1].pinDate.startsWith("Yesterday, "));
  assert.equal(row(a, 68).pinDate, "Dec 31, 2025");
  assert.deepEqual(ages("today"), [0]);
  assert.deepEqual(ages("week"), [0, 1, 6]);
  assert.deepEqual(ages("month"), [0, 1, 6, 7, 29]);
  assert.deepEqual(ages("February 2026"), [29, 30]);
  assert.deepEqual(ages("March 2026"), [0, 1, 6, 7]);
  assert.deepEqual(ages("March 2025"), []);
});

test("pins reorder current results once and never bypass search or date filters", () => {
  const recent = row(a, 1);
  const old = row(b, 30, "Lecture 7 regression");
  const rows = [recent, old];
  const pins = new Set([b, user]);
  assert.deepEqual(matchingThreads(rows, "", "", pins), [old, recent]);
  assert.deepEqual(matchingThreads(rows, "wk 5", "", pins), [recent]);
  assert.deepEqual(matchingThreads(rows, "lec 07", "pinned", pins), [old]);
  assert.deepEqual(matchingThreads(rows, "lec 7", "week", pins), []);
  assert.deepEqual(matchingThreads(rows, "wk 5", "pinned", pins), []);
  assert.deepEqual(matchingThreads([], "", "pinned", pins), []);
});

test("a title match beyond the first 500 rows still appears in the pinned results", () => {
  const rows = Array.from({ length: 519 }, (_, i) => row(
    "30000000-0000-4000-8000-" + String(i).padStart(12, "0"), i, "Problem set " + i,
  ));
  const last = rows[518];
  const pins = new Set([last.id, rows[105].id]);
  assert.equal(matchingThreads(rows, "", "", pins)[0], rows[105]);
  assert.deepEqual(matchingThreads(rows, "pset 518", "pinned", pins), [last]);
});
