import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearDrafts, courseDrafts, draftKey, DRAFT_MAX_AGE, DRAFT_STORAGE, readDraft, saveDraft, threadLocation,
} from "../src/lib/question-draft.ts";

const now = Date.parse("2026-12-24T09:00:00.000Z");
const key = draftKey("course-a");
const material = { source_id: "reading-a", unit_id: "chapter-2" };
const text = "How does this relate to\nwhat we covered last week? ";

function tab() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [user, course, thread, source, unit, practice] = [1, 2, 3, 4, 5, 6].map(uuid);

test("draft history opens the original context without putting a question in the URL", () => {
  const store = tab();
  const cases = [
    [draftKey(course), "New question", ""],
    [draftKey(course, thread), "Follow-up", `?c=${thread}`],
    [draftKey(course, undefined, { source_id: source }), "Reading", `?source=${source}`],
    [draftKey(course, undefined, { source_id: source, unit_id: unit }), "Passage", `?source=${source}&unit=${unit}`],
    [draftKey(course, thread, { source_id: source, unit_id: unit }), "Follow-up · Passage", `?c=${thread}&source=${source}&unit=${unit}`],
    [draftKey(course, undefined, undefined, practice), "Practice", `?practice=${practice}`],
  ];
  for (const [key] of cases) saveDraft(user, key, text, store, now);
  const history = courseDrafts(user, course, store, now);
  assert.deepEqual(history, cases.reverse().map(([key, label, query]) => ({
    key, label, text, at: now, href: `/app/courses/${course}${query}`,
  })));
  saveDraft(user, history[2].key, "", store, now);
  assert.ok(!courseDrafts(user, course, store, now).some((row) => row.key === history[2].key));
});

test("draft history excludes other accounts and courses, expired edits and blocked storage", () => {
  const store = tab();
  saveDraft(user, draftKey(course), text, store, now);
  saveDraft(user, draftKey(uuid(9)), "Another course", store, now);
  assert.equal(courseDrafts(user, course, store, now + DRAFT_MAX_AGE - 1).length, 1);
  assert.deepEqual(courseDrafts(user, course, store, now + DRAFT_MAX_AGE), []);
  assert.deepEqual(courseDrafts(uuid(8), course, store, now), []);
  assert.deepEqual(courseDrafts(user, course, null, now), []);
  assert.deepEqual(courseDrafts(user, course, { ...store, getItem() { throw new Error("blocked"); } }, now), []);
});

test("draft history skips malformed keys and impossible context mixes without hiding valid questions", () => {
  const store = tab();
  const keys = [
    "not JSON", " " + draftKey(course), JSON.stringify([course]),
    draftKey(course, "../other?redirect=1"), draftKey(course, thread, { source_id: source + "#foo" }),
    JSON.stringify([course, null, null, unit, null]), JSON.stringify([course, thread, null, null, practice]),
    JSON.stringify([course, null, source, null, practice]), draftKey(course), draftKey(course),
  ];
  const entries = keys.map((key) => ({ key, text, at: now }));
  entries.unshift({ key: draftKey(course, thread), text: "password=example", at: now });
  store.setItem(DRAFT_STORAGE, JSON.stringify({ owner: user, entries }));
  assert.deepEqual(courseDrafts(user, course, store, now).map((r) => r.key), [draftKey(course)]);
});

test("preserves the exact unsent question only for the matching account in that tab", () => {
  const store = tab();
  assert.ok(saveDraft("a", key, text, store, now));
  assert.equal(readDraft("a", key, store, now + 1), text);
  assert.equal(readDraft("b", key, store, now + 1), null);
  assert.equal(readDraft("a", key, tab(), now + 1), null);
  saveDraft("b", key, "Can we make a diagram?", store, now + 2);
  assert.equal(readDraft("a", key, store, now + 3), null);
  clearDrafts(store);
  assert.equal(store.getItem(DRAFT_STORAGE), null);
});

test("course, practice, conversation, reading and passage drafts have independent keys", () => {
  const store = tab();
  const names = [
    key, draftKey("course-b"), draftKey("course-a", "thread"), draftKey("course-a", undefined, material),
    draftKey("course-a", "thread", material), draftKey("course-a", undefined, { source_id: "reading-a" }),
    draftKey("course-a", undefined, { ...material, unit_id: "chapter-1" }),
    draftKey("course-a", undefined, undefined, "practice-a"),
  ];
  for (const [i, name] of names.entries()) saveDraft("a", name, "Question " + i, store, now);
  for (const [i, name] of names.entries()) assert.equal(readDraft("a", name, store, now), "Question " + i);
  saveDraft("a", key, "", store, now);
  assert.equal(readDraft("a", key, store, now), null);
  assert.equal(readDraft("a", names[1], store, now), "Question 1");
  assert.equal(draftKey("course-a", "thread", undefined, "practice-a"), names[2]);
});

test("drops expired, future and corrupt records without blocking the next edit", () => {
  const store = tab();
  saveDraft("a", key, text, store, now);
  assert.equal(readDraft("a", key, store, now + DRAFT_MAX_AGE - 1), text);
  assert.equal(readDraft("a", key, store, now + DRAFT_MAX_AGE), null);
  assert.equal(readDraft("a", key, store, now - 1), null);
  for (const raw of ["{", "null", "false", '{"owner":"a","entries":[{"at":1}]}', '{"owner":"a","entries":{}}']) {
    store.setItem(DRAFT_STORAGE, raw);
    assert.equal(readDraft("a", key, store, now), null);
    assert.ok(saveDraft("a", key, text, store, now));
  }
});

test("updates recency, limits saved drafts and clears a prior copy on a blank or unsuitable edit", () => {
  const store = tab();
  for (let i = 0; i < 12; i++) saveDraft("a", String(i), text, store, now);
  saveDraft("a", "0", "newest", store, now + 1);
  saveDraft("a", "12", text, store, now + 2);
  assert.equal(readDraft("a", "0", store, now + 2), "newest");
  assert.equal(readDraft("a", "1", store, now + 2), null);
  for (const value of [" \n  ", "x".repeat(8001), "password: [omitted]", "access_token = [omitted]"]) {
    saveDraft("a", key, text, store, now + 3);
    assert.equal(saveDraft("a", key, value, store, now + 4), false);
    assert.equal(readDraft("a", key, store, now + 5), null);
  }
});

test("storage denial and quota errors leave composer and sign-out working", () => {
  const denied = () => { throw new Error("disabled"); };
  const unavailable = { getItem: denied, setItem: denied, removeItem: denied };
  for (const store of [null, unavailable]) {
    assert.equal(readDraft("a", key, store), null);
    assert.equal(saveDraft("a", key, text, store), false);
    clearDrafts(store);
  }
  const store = tab();
  saveDraft("a", key, "initial", store, now);
  assert.equal(saveDraft("a", key, text, { ...store, setItem: denied }, now), false);
  assert.equal(readDraft("a", key, store, now), null);
});

test("a saved chat URL contains only the thread and an optional verified material identity", () => {
  assert.equal(threadLocation("course", "thread"), "/app/courses/course?c=thread");
  const selection = { ...material, title: "Private reading name", page: 123 };
  assert.equal(threadLocation("course", "thread", selection),
    "/app/courses/course?c=thread&source=reading-a&unit=chapter-2");
});
