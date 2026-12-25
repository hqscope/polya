import { test } from "node:test";
import assert from "node:assert/strict";

import { keepsFollowing } from "../src/lib/follow-scroll.ts";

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
