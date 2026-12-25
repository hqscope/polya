import test from "node:test";
import assert from "node:assert/strict";
import {
  answerIndex, changeSavedAnswer, matchSavedAnswer,
  deviceOnlyKey, savedAnswerIds, savedAnswersKey, SAVED_ANSWER_LIMIT, syncSavedAnswers,
} from "../src/lib/saved-answers.ts";
import { memoryStorage } from "./helpers/memory-storage.ts";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = id(1);
const course = id(2);
const thread = { id: id(9), user_id: user, course_id: course, exam_id: null, title: "Vectors" };
const row = { id: id(10), role: "assistant", user_id: user, created_at: "2026-12-01",
  conversation_id: thread.id, content: "Which way does it point? [1]", polya_conversations: thread };
const key = savedAnswersKey(user, course)!;

test("local saves keep only IDs and separate accounts and courses", () => {
  const store = memoryStorage();
  const at = new Date();
  assert.equal(changeSavedAnswer(store, key, row.id, true, at), "ok");
  assert.deepEqual(savedAnswerIds(store, key), [row.id]);
  assert.deepEqual(JSON.parse(store.getItem(key)!), { account: [], waiting: { [row.id]: at.toISOString() }, copied: [row.id] });
  assert.equal(store.getItem(deviceOnlyKey(key)), JSON.stringify([row.id]));
  assert.equal(store.getItem(savedAnswersKey(id(7), course)!), null);
  assert.equal(store.getItem(savedAnswersKey(user, id(6))!), null);
  assert.equal(savedAnswersKey("", course), null);
  assert.equal(savedAnswersKey(user, "bad"), null);
  assert.equal(changeSavedAnswer(store, null, row.id, true), "unavailable");
  assert.equal(changeSavedAnswer(store, key, "not-a-message", true), "unavailable");
});

test("edits merge across tabs with newest first, idempotent saves and removals", () => {
  const store = memoryStorage();
  for (const n of [10, 11, 10, 12]) changeSavedAnswer(store, key, id(n), true, new Date(Date.UTC(2026, 11, 26, 0, n)));
  assert.deepEqual(savedAnswerIds(store, key), [id(12), id(11), id(10)]);
  for (const n of [11, 11, 12]) changeSavedAnswer(store, key, id(n), false);
  assert.deepEqual(savedAnswerIds(store, key), [id(10)]);
  changeSavedAnswer(store, key, id(10), false);
  assert.deepEqual(savedAnswerIds(store, key), []);
});

test("a full list never silently evicts an answer", () => {
  const store = memoryStorage();
  const full = Array.from({ length: SAVED_ANSWER_LIMIT }, (_, i) => id(i));
  store.setItem(deviceOnlyKey(key), JSON.stringify(full));
  assert.equal(changeSavedAnswer(store, key, id(999), true), "full");
  assert.deepEqual(savedAnswerIds(store, key), full);
  assert.equal(changeSavedAnswer(store, key, id(0), false), "ok");
  assert.equal(changeSavedAnswer(store, key, id(999), true), "ok");
  assert.deepEqual(savedAnswerIds(store, key), [id(999), ...full.slice(1)]);
});

test("damaged data never becomes a link or an unrestricted query", () => {
  const store = memoryStorage();
  assert.deepEqual(savedAnswerIds(store, key), []);
  for (const raw of ["", "{", "null", "false", "{}", JSON.stringify([{}, 6, "invalid", null]),
    JSON.stringify({ account: ["/other", 4], waiting: { "../app": "2026-12-01", [id(10)]: "never" } })]) {
    store.setItem(key, raw);
    store.setItem(deviceOnlyKey(key), raw);
    assert.deepEqual(savedAnswerIds(store, key), []);
  }
  store.setItem(deviceOnlyKey(key), JSON.stringify([row, row.id, row.id, "/other"]));
  assert.deepEqual(savedAnswerIds(store, key), [row.id]);
});

test("blocked reads and quota failures are reported without claiming a save", () => {
  const blocked = () => { throw new Error("blocked"); };
  const store = memoryStorage();
  for (const keyName of ["getItem", "setItem"]) {
    assert.equal(changeSavedAnswer({ ...store, [keyName]: blocked }, key, row.id, true), "unavailable");
  }
  changeSavedAnswer(store, key, row.id, true);
  assert.equal(changeSavedAnswer({ ...store, setItem: blocked }, key, row.id, false), "unavailable");
  assert.deepEqual(savedAnswerIds(store, key), [row.id]);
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

// One account's saved answers, shared by every device in a test.
function account({ gone = [] as string[], signedIn = user } = {}) {
  const saved = new Map<string, string>();
  const state = { saved, signedIn, down: false, listDown: false, during: () => {} };
  const db = {
    auth: { getSession: async () => ({ data: { session: { user: { id: state.signedIn } } } }) },
    from(table: string) {
      let listing = table === "polya_saved_answers";
      let run = () => state.signedIn !== user ? [] : [...saved].sort(([, a], [, b]) => b.localeCompare(a)).map(([message_id]) => ({ message_id }) as object);
      const query = {
        select: () => query, eq: () => query, order: () => query, limit: () => query, abortSignal: () => query,
        in(_: string, ids: string[]) {
          const before = run;
          run = () => {
            if (state.signedIn !== user) return [];
            if (table === "polya_messages") return ids.filter((message) => !gone.includes(message)).map((message) => ({ id: message }));
            ids.forEach((message) => saved.delete(message));
            return before();
          };
          return query;
        },
        delete: () => { listing = false; return query; },
        upsert(rows: { message_id: string; saved_at: string }[]) {
          listing = false;
          run = () => {
            for (const { message_id, saved_at } of rows) if (!saved.has(message_id)) saved.set(message_id, saved_at);
            return [];
          };
          return query;
        },
        then(done: (value: unknown) => void) {
          state.during();
          done(state.down || (state.listDown && listing) ? { data: null, error: { message: "down" } } : { data: run(), error: null });
        },
      };
      return query;
    },
  };
  return { ...state, state, sync: (store: ReturnType<typeof memoryStorage>) => syncSavedAnswers(db as never, store, { userId: user, courseId: course }) };
}

test("answers saved on two devices before now become one list, each once and in order", async () => {
  const { sync, saved } = account();
  const phone = memoryStorage();
  const laptop = memoryStorage();
  phone.setItem(deviceOnlyKey(key), JSON.stringify([id(12), id(10)]));
  laptop.setItem(deviceOnlyKey(key), JSON.stringify([id(12), id(11)]));
  await sync(phone);
  assert.deepEqual(savedAnswerIds(phone, key), [id(12), id(10)]);
  await sync(laptop);
  await sync(phone);
  assert.equal(saved.size, 3);
  assert.deepEqual(savedAnswerIds(phone, key), savedAnswerIds(laptop, key));
});

test("going back to the release that kept answers in the browser, and forward again, loses nothing", async () => {
  const { sync, saved } = account();
  const store = memoryStorage();
  const old = () => JSON.parse(store.getItem(deviceOnlyKey(key))!) as string[];
  store.setItem(deviceOnlyKey(key), JSON.stringify([id(11), id(10)]));
  changeSavedAnswer(store, key, id(12), true);
  await sync(store);
  assert.deepEqual(old(), [id(12), id(11), id(10)]);
  // The old release saves one, removes one, and then clears the last.
  store.setItem(deviceOnlyKey(key), JSON.stringify([id(13), id(12), id(10)]));
  await sync(store);
  assert.deepEqual([...saved.keys()].sort(), [id(10), id(12), id(13)]);
  assert.deepEqual([...savedAnswerIds(store, key)].sort(), [id(10), id(12), id(13)]);
  store.removeItem(deviceOnlyKey(key));
  await sync(store);
  assert.equal(saved.size, 0);
});

test("someone else signing in halfway through doesn't lose an answer or a removal", async () => {
  const { sync, saved, state } = account();
  const store = memoryStorage();
  changeSavedAnswer(store, key, id(10), true);
  await sync(store);
  changeSavedAnswer(store, key, id(10), false);
  changeSavedAnswer(store, key, id(11), true);
  state.during = () => { state.signedIn = id(7); };
  await assert.rejects(sync(store));
  assert.deepEqual(savedAnswerIds(store, key), [id(11)]);
  assert.deepEqual([...saved.keys()], [id(10)]);
  state.during = () => {};
  state.signedIn = user;
  await sync(store);
  assert.deepEqual([...saved.keys()], [id(11)]);
});

test("an answer that was received isn't sent again after another device removes it", async () => {
  const { sync, saved, state } = account();
  const store = memoryStorage();
  changeSavedAnswer(store, key, id(10), true);
  state.listDown = true;
  await assert.rejects(sync(store));
  assert.deepEqual(savedAnswerIds(store, key), [id(10)]);
  saved.delete(id(10));
  state.listDown = false;
  await sync(store);
  assert.equal(saved.size, 0);
  assert.deepEqual(savedAnswerIds(store, key), []);
});

test("nothing is sent from a browser that can't note that it was", async () => {
  const { sync, saved } = account();
  const store = memoryStorage();
  store.setItem(deviceOnlyKey(key), JSON.stringify([id(10)]));
  await assert.rejects(sync({ ...store, setItem: () => { throw new Error("blocked"); } }));
  assert.equal(saved.size, 0);
  assert.deepEqual(savedAnswerIds(store, key), [id(10)]);
});

test("an answer removed on one device goes from the other and doesn't come back", async () => {
  const { sync, saved } = account();
  const phone = memoryStorage();
  const laptop = memoryStorage();
  changeSavedAnswer(phone, key, id(10), true);
  await sync(phone);
  await sync(laptop);
  changeSavedAnswer(laptop, key, id(10), false);
  await sync(laptop);
  await sync(phone);
  assert.deepEqual(savedAnswerIds(phone, key), []);
  await sync(phone);
  assert.equal(saved.size, 0);
});

test("changes wait on the device while the account can't be reached, then arrive", async () => {
  const { sync, saved, state } = account();
  const store = memoryStorage();
  store.setItem(deviceOnlyKey(key), JSON.stringify([id(10)]));
  state.down = true;
  changeSavedAnswer(store, key, id(11), true);
  await assert.rejects(sync(store));
  assert.deepEqual(savedAnswerIds(store, key), [id(11), id(10)]);
  state.down = false;
  await sync(store);
  assert.deepEqual([...saved.keys()].sort(), [id(10), id(11)]);
});

test("a change made while the list is being read is kept for the next time", async () => {
  const { sync, saved, state } = account();
  const store = memoryStorage();
  changeSavedAnswer(store, key, id(10), true);
  state.during = () => {
    state.during = () => {};
    changeSavedAnswer(store, key, id(10), false);
    changeSavedAnswer(store, key, id(11), true);
  };
  await sync(store);
  assert.deepEqual(savedAnswerIds(store, key), [id(11)]);
  await sync(store);
  assert.deepEqual([...saved.keys()], [id(11)]);
});

test("an answer whose chat is gone doesn't hold the others back, and nothing is sent for another account", async () => {
  const { sync, saved } = account({ gone: [id(10)] });
  const store = memoryStorage();
  store.setItem(deviceOnlyKey(key), JSON.stringify([id(10), id(11)]));
  await sync(store);
  assert.deepEqual([...saved.keys()], [id(11)]);
  assert.deepEqual(savedAnswerIds(store, key), [id(11)]);

  const other = account({ signedIn: id(7) });
  changeSavedAnswer(store, key, id(12), true);
  await assert.rejects(other.sync(store));
  assert.equal(other.saved.size, 0);
  assert.deepEqual(savedAnswerIds(store, key), [id(12), id(11)]);
});
