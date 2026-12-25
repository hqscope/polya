import { test } from "node:test";
import assert from "node:assert/strict";

import { followTop, keepsFollowing } from "../src/lib/follow-scroll.ts";

const pane = (scrollTop: number, scrollHeight = 1000) => ({ scrollTop, scrollHeight, clientHeight: 400 });

test("a small scroll up near the bottom stops following", () => {
  assert.equal(keepsFollowing(pane(592), 600, true), false);
  assert.equal(keepsFollowing(pane(100), 600, true), false);
});

test("coming back near the bottom follows again; partway down doesn't", () => {
  assert.equal(keepsFollowing(pane(520), 500, false), true);
  assert.equal(keepsFollowing(pane(300), 200, false), false);
});

test("new text arriving below, or content getting shorter, keeps following", () => {
  assert.equal(keepsFollowing(pane(600, 1300), 600, true), true);
  assert.equal(keepsFollowing(pane(500, 900), 600, true), true);
});

test("a reply is followed to its end until it fills the pane, then held at its start", () => {
  assert.equal(followTop(pane(500, 1000), 700), 600);
  assert.equal(followTop(pane(600, 1100), 700), 684);
  assert.equal(followTop(pane(684, 3000), 700), 684);
});

test("a reader who has moved on past the start isn't pulled back up", () => {
  assert.equal(followTop(pane(900, 3000), 700), 900);
});

test("with no reply arriving, a chat opens at its end", () => {
  assert.equal(followTop(pane(0, 3000), null), 2600);
});
