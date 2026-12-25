import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearDrafts, courseDrafts, draftKey, draftRestriction, DRAFT_MAX_AGE, DRAFT_STORAGE, examDraftKey, leaveReadingDraft,
  latestDraftShortcut, readDraft, retryDraft, saveDraft, threadLocation,
} from "../src/lib/question-draft.ts";
import { memoryStorage } from "./helpers/memory-storage.ts";

const now = Date.parse("2026-12-24T09:00:00.000Z");
const key = draftKey("course-a");
const material = { source_id: "reading-a", unit_id: "chapter-2" };
const text = "How does this relate to\nwhat we covered last week? ";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [user, course, thread, source, unit, practice] = [1, 2, 3, 4, 5, 6].map(uuid);

const passageKey = draftKey(course, undefined, { source_id: source, unit_id: unit });
const courseKey = draftKey(course);
const previous = "My course question";

function conflictingDrafts(question = text, destination = previous) {
  const store = memoryStorage();
  saveDraft(user, courseKey, destination, store, now);
  saveDraft(user, passageKey, question, store, now);
  const notice = leaveReadingDraft(user, passageKey, question, undefined, store, now);
  assert.ok(notice.kind === "choose");
  return { store, notice };
}

test("a course question can resume without changing either draft or copying it to another context", () => {
  const { store, notice } = conflictingDrafts();
  const both = store.getItem(DRAFT_STORAGE);
  assert.equal(notice.addition, "append");
  assert.equal(notice.reading, text);
  assert.equal(notice.course, previous);
  const choice = { ...notice, action: "resume" } as const;
  assert.deepEqual(leaveReadingDraft(user, passageKey, text, choice, store, now + 10),
    { kind: "open", key: courseKey, text: previous });
  assert.equal(store.getItem(DRAFT_STORAGE), both);
  assert.equal(leaveReadingDraft(uuid(9), passageKey, text, choice, store, now).kind, "changed");
  const other = draftKey(course, undefined, { source_id: source, unit_id: uuid(9) });
  saveDraft(user, other, text, store, now);
  assert.equal(leaveReadingDraft(user, other, text, choice, store, now).kind, "changed");
  assert.equal(readDraft(user, other, store, now), text);
});

test("adding a reading question keeps the source copy, appends exactly once and preserves unrelated drafts", () => {
  const { store, notice } = conflictingDrafts(text, previous + "\n");
  const choice = { ...notice, action: "append" } as const;
  const unrelated = draftKey(course, thread, { source_id: source });
  saveDraft(user, unrelated, "Other", store, now);
  const merged = previous + "\n\n" + text;
  assert.deepEqual(leaveReadingDraft(user, passageKey, text, choice, store, now + 1),
    { kind: "open", key: courseKey, text: merged });
  assert.equal(readDraft(user, courseKey, store, now + 1), merged);
  assert.equal(readDraft(user, passageKey, store, now + 1), text);
  assert.equal(readDraft(user, unrelated, store, now + 1), "Other");
  assert.equal(leaveReadingDraft(user, passageKey, text, choice, store, now + 1).kind, "changed");
  const again = leaveReadingDraft(user, passageKey, text, undefined, store, now + 1);
  assert.ok(again.kind === "choose" && again.addition === "duplicate");
});

test("neither action writes over expired, changed, inaccessible or missing drafts", () => {
  for (const action of ["append", "resume"] as const) {
    const { store, notice } = conflictingDrafts();
    const choice = { ...notice, action };
    const before = store.getItem(DRAFT_STORAGE);
    assert.equal(leaveReadingDraft(user, passageKey, text, choice, store, now + DRAFT_MAX_AGE).kind, "changed");
    assert.equal(leaveReadingDraft(user, passageKey, text, choice, null, now).kind, "changed");
    assert.equal(leaveReadingDraft(user, passageKey, "New edit", choice, store, now).kind, "changed");
    assert.equal(store.getItem(DRAFT_STORAGE), before);
    for (const key of [passageKey, courseKey]) {
      for (const update of ["Edited elsewhere", ""]) {
        store.setItem(DRAFT_STORAGE, before!);
        saveDraft(user, key, update, store, now);
        const changed = store.getItem(DRAFT_STORAGE);
        assert.equal(leaveReadingDraft(user, passageKey, text, choice, store, now).kind, "changed");
        assert.equal(store.getItem(DRAFT_STORAGE), changed);
      }
    }
  }
});

test("a quota error, unsuitable edit, or oversized combined question cannot erase a draft", () => {
  const { store, notice } = conflictingDrafts();
  const before = store.getItem(DRAFT_STORAGE);
  const denied = { ...store, setItem() { throw new Error("quota"); } };
  assert.equal(leaveReadingDraft(user, passageKey, text, { ...notice, action: "append" }, denied, now).kind, "unsaved");
  assert.equal(store.getItem(DRAFT_STORAGE), before);
  saveDraft(user, passageKey, "", store, now);
  assert.equal(leaveReadingDraft(user, passageKey, "x".repeat(8001), undefined, store, now).kind, "unsaved");
  assert.equal(readDraft(user, courseKey, store, now), previous);
  for (const size of [7997, 7998]) {
    const { store, notice } = conflictingDrafts("?", "x".repeat(size));
    const result = leaveReadingDraft(user, passageKey, "?", { ...notice, action: "append" }, store, now);
    assert.equal(notice.addition, size === 7997 ? "append" : "too_long");
    assert.equal(result.kind, size === 7997 ? "open" : "unsaved");
    assert.equal(readDraft(user, courseKey, store, now)?.length, size === 7997 ? 8000 : 7998);
    assert.equal(readDraft(user, passageKey, store, now), "?");
  }
});

test("blank seeds, matching text and a lone reading draft resolve in one click and respect the thread", () => {
  const store = memoryStorage();
  saveDraft(user, courseKey, previous, store, now);
  for (const seed of ["", " \n", previous]) {
    assert.deepEqual(leaveReadingDraft(user, passageKey, seed, undefined, store, now),
      { kind: "open", key: courseKey, text: previous });
  }
  const scoped = draftKey(course, thread, { source_id: source });
  saveDraft(user, scoped, text, store, now);
  assert.deepEqual(leaveReadingDraft(user, scoped, text, undefined, store, now),
    { kind: "open", key: draftKey(course, thread), text });
  assert.equal(readDraft(user, scoped, store, now), null);
  assert.equal(readDraft(user, courseKey, store, now), previous);
  assert.equal(readDraft(user, draftKey(course, thread), store, now), text);
  assert.deepEqual(leaveReadingDraft(user, passageKey, text, undefined, null, now),
    { kind: "open", key: courseKey, text });
  assert.equal(leaveReadingDraft(user, courseKey, text, undefined, store, now).kind, "changed");
});

test("draft history opens the original context without putting a question in the URL", () => {
  const store = memoryStorage();
  const cases = [
    [draftKey(course), "New question", ""],
    [draftKey(course, thread), "Follow-up", `?c=${thread}`],
    [draftKey(course, undefined, { source_id: source }), "Reading", `?source=${source}`],
    [draftKey(course, undefined, { source_id: source, unit_id: unit }), "Passage", `?source=${source}&unit=${unit}`],
    [draftKey(course, thread, { source_id: source, unit_id: unit }), "Follow-up · Passage", `?c=${thread}&source=${source}&unit=${unit}`],
    [draftKey(course, undefined, undefined, practice), "Practice", `?practice=${practice}`],
  ];
  for (const [key, label, query] of cases) {
    saveDraft(user, key, text, store, now);
    assert.deepEqual(latestDraftShortcut(user, [{ id: course }], store, now), {
      label, courseId: course, at: now, href: `/app/courses/${course}${query}`,
    });
  }
  const history = courseDrafts(user, course, store, now);
  assert.deepEqual(history, cases.reverse().map(([key, label, query]) => ({
    key, label, text, at: now, href: `/app/courses/${course}${query}`,
  })));
  saveDraft(user, history[2].key, "", store, now);
  assert.ok(!courseDrafts(user, course, store, now).some((row) => row.key === history[2].key));
});

test("draft shortcuts select the most recent eligible course without retaining text or extending expiry", () => {
  const store = memoryStorage();
  const other = uuid(7);
  const both = [{ id: course }, { id: other }];
  saveDraft(user, passageKey, text, store, now);
  saveDraft(user, draftKey(other, thread), "Private sample", store, now + 12);
  saveDraft(user, draftKey(uuid(9)), "Removed course", store, now + 13);
  const before = store.getItem(DRAFT_STORAGE);
  assert.deepEqual(latestDraftShortcut(user, both, store, now + 14), {
    courseId: other, at: now + 12, label: "Follow-up", href: `/app/courses/${other}?c=${thread}`,
  });
  const target = [{ id: course }];
  assert.deepEqual(latestDraftShortcut(user, target, store, now + 14), {
    courseId: course, at: now, label: "Passage", href: `/app/courses/${course}?source=${source}&unit=${unit}`,
  });
  assert.equal(latestDraftShortcut(user, target, store, now + DRAFT_MAX_AGE), null);
  assert.equal(latestDraftShortcut(user, both, store, now + DRAFT_MAX_AGE)?.courseId, other);
  assert.equal(latestDraftShortcut(user, both, store, now + DRAFT_MAX_AGE + 12), null);
  assert.equal(latestDraftShortcut(user, [], store, now + 14), null);
  assert.equal(latestDraftShortcut(uuid(8), both, store, now + 14), null);
  assert.equal(latestDraftShortcut(user, both, null, now + 14), null);
  assert.equal(latestDraftShortcut(user, both, { ...store, getItem() { throw new Error("blocked"); } }, now + 14), null);
  assert.equal(store.getItem(DRAFT_STORAGE), before);
});

test("an edited tab cannot supply a shortcut URL, label or foreign context", () => {
  const store = memoryStorage();
  const entries = [
    { key: JSON.stringify([course, null, null, unit, null]), at: now + 1 },
    { key: draftKey(course, "https://elsewhere.example"), at: now + 2 },
    { key: draftKey(course, thread), at: now + 20 },
    { key: passageKey, at: now + 4 },
    { key: courseKey, at: now + 3 },
  ].map((entry) => ({ ...entry, text, href: "https://elsewhere.example", label: text }));
  store.setItem(DRAFT_STORAGE, JSON.stringify({ owner: user, entries }));
  assert.deepEqual(latestDraftShortcut(user, [{ id: course }], store, now + 10), {
    courseId: course, at: now + 4, label: "Passage", href: `/app/courses/${course}?source=${source}&unit=${unit}`,
  });
});

test("draft history excludes other accounts and courses, expired edits and blocked storage", () => {
  const store = memoryStorage();
  saveDraft(user, draftKey(course), text, store, now);
  saveDraft(user, draftKey(uuid(9)), "Another course", store, now);
  assert.equal(courseDrafts(user, course, store, now + DRAFT_MAX_AGE - 1).length, 1);
  assert.deepEqual(courseDrafts(user, course, store, now + DRAFT_MAX_AGE), []);
  assert.deepEqual(courseDrafts(uuid(8), course, store, now), []);
  assert.deepEqual(courseDrafts(user, course, null, now), []);
  assert.deepEqual(courseDrafts(user, course, { ...store, getItem() { throw new Error("blocked"); } }, now), []);
});

test("draft history skips malformed keys and impossible context mixes without hiding valid questions", () => {
  const store = memoryStorage();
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
  const store = memoryStorage();
  assert.ok(saveDraft("a", key, text, store, now));
  assert.equal(readDraft("a", key, store, now + 1), text);
  assert.equal(readDraft("b", key, store, now + 1), null);
  assert.equal(readDraft("a", key, memoryStorage(), now + 1), null);
  saveDraft("b", key, "Can we make a diagram?", store, now + 2);
  assert.equal(readDraft("a", key, store, now + 3), null);
  clearDrafts(store);
  assert.equal(store.getItem(DRAFT_STORAGE), null);
});

test("course, practice, conversation, reading and passage drafts have independent keys", () => {
  const store = memoryStorage();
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
  const store = memoryStorage();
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
  const store = memoryStorage();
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
  const store = memoryStorage();
  saveDraft("a", key, "initial", store, now);
  assert.equal(saveDraft("a", key, text, { ...store, setItem: denied }, now), false);
  assert.equal(readDraft("a", key, store, now), null);
});

test("a quota error drops only the superseded draft and keeps other drafts until their original expiry", () => {
  const { store } = conflictingDrafts();
  const size = store.getItem(DRAFT_STORAGE)!.length;
  const full = { ...store, setItem(key: string, value: string) {
    if (value.length > size) throw new Error("quota");
    store.setItem(key, value);
  } };
  const edit = "Math ".repeat(50);
  assert.equal(saveDraft(user, courseKey, edit, full, now + 1), false);
  assert.equal(readDraft(user, courseKey, store, now + 1), null);
  assert.equal(readDraft(user, passageKey, store, now + 1), text);
  const before = store.getItem(DRAFT_STORAGE);
  assert.equal(retryDraft(user, courseKey, edit, full, now + 2), false);
  assert.equal(store.getItem(DRAFT_STORAGE), before);
  assert.equal(retryDraft(user, courseKey, edit, store, now + 3), true);
  assert.equal(readDraft(user, courseKey, store, now + DRAFT_MAX_AGE), edit);
  assert.equal(readDraft(user, passageKey, store, now + DRAFT_MAX_AGE), null);
});

test("denied writes keep other drafts and hide stale versions for this page, including history", () => {
  const { store } = conflictingDrafts();
  const before = store.getItem(DRAFT_STORAGE);
  const write = store.setItem;
  store.setItem = () => { throw new Error("blocked"); };
  assert.equal(saveDraft(user, courseKey, "A newer draft", store, now), false);
  assert.equal(store.getItem(DRAFT_STORAGE), before);
  assert.deepEqual(courseDrafts(user, course, store, now).map((item) => item.key), [passageKey]);
  assert.equal(readDraft(user, courseKey, store, now), null);
  assert.equal(readDraft(user, passageKey, store, now), text);
  store.setItem = write;
  assert.equal(retryDraft(user, courseKey, "Latest edit", store, now), true);
  assert.equal(readDraft(user, courseKey, store, now), "Latest edit");
  assert.equal(readDraft(user, passageKey, store, now), text);
});

test("an unreadable tab, a different owner and a newer edit prevent retries from clobbering drafts", () => {
  const { store } = conflictingDrafts();
  const before = store.getItem(DRAFT_STORAGE);
  const blocked = { ...store, getItem() { throw new Error("denied"); } };
  assert.equal(saveDraft(user, courseKey, "Update", blocked, now), false);
  assert.equal(retryDraft(user, courseKey, "Update", blocked, now), false);
  assert.equal(retryDraft(user, courseKey, "Update", store, now), false);
  assert.equal(retryDraft(uuid(54), courseKey, "Update", store, now), false);
  assert.equal(retryDraft(user, courseKey, previous, store, now), true);
  assert.equal(store.getItem(DRAFT_STORAGE), before);
});

test("clearing the question after writes resume removes its blocked version across page reloads", () => {
  const { store } = conflictingDrafts();
  const write = store.setItem;
  store.setItem = () => { throw new Error("blocked"); };
  saveDraft(user, courseKey, "Unsaved edit", store, now);
  store.setItem = write;
  saveDraft(user, courseKey, "", store, now + 1);
  const reload = { ...store };
  assert.equal(readDraft(user, courseKey, reload, now + 1), null);
  assert.equal(readDraft(user, passageKey, reload, now + 1), text);
});

test("retry uses the same privacy and size filters and never stores rejected text", () => {
  const store = memoryStorage();
  assert.equal(draftRestriction("x".repeat(8000)), null);
  assert.equal(draftRestriction("x".repeat(8001)), "too_long");
  assert.equal(draftRestriction("password: [omitted]"), "sensitive");
  for (const value of [" ", "x".repeat(8001), "password: [omitted]", "access_token = [omitted]"]) {
    assert.equal(retryDraft(user, courseKey, value, store, now), false);
    assert.equal(store.getItem(DRAFT_STORAGE), null);
  }
});

test("a saved chat URL contains only the thread and an optional verified material identity", () => {
  assert.equal(threadLocation("course", "thread"), "/app/courses/course?c=thread");
  const selection = { ...material, title: "Private reading name", page: 123 };
  assert.equal(threadLocation("course", "thread", selection),
    "/app/courses/course?c=thread&source=reading-a&unit=chapter-2");
});

test("a message typed to an exam's coach is kept, and course lists don't offer it as a course question", () => {
  const store = memoryStorage();
  assert.equal(saveDraft(user, examDraftKey(practice), text, store, now), true);
  assert.equal(readDraft(user, examDraftKey(practice), store, now), text);
  assert.deepEqual(courseDrafts(user, course, store, now), []);
  assert.equal(latestDraftShortcut(user, [{ id: course }], store, now), null);
});
