import assert from "node:assert/strict";
import { test } from "node:test";

import { missesReturn, stepAfterPractice } from "../src/lib/practice-end.ts";
import type { NextStep } from "../src/lib/next-step.ts";

const words = { title: "", reason: "", action: "" };
const topic: NextStep = { ...words, kind: "topic", topicId: "cells" };
const mixed: NextStep = { ...words, kind: "mixed" };
const retry: NextStep = { ...words, kind: "retry" };

test("finishing practice never sends the student straight back to the same practice", () => {
  assert.equal(stepAfterPractice(topic, "cells"), null);
  assert.equal(stepAfterPractice(mixed, null), null);
  assert.equal(stepAfterPractice(null, "cells"), null);
});

test("anything else is the next step", () => {
  assert.equal(stepAfterPractice(topic, "enzymes"), topic);
  assert.equal(stepAfterPractice(topic, null), topic);
  assert.equal(stepAfterPractice(mixed, "cells"), mixed);
  assert.equal(stepAfterPractice(retry, "cells"), retry);
});

test("a finished set says when missed questions come back", () => {
  assert.equal(missesReturn(0), null);
  assert.equal(missesReturn(1), "The one you missed comes back in a day.");
  assert.equal(missesReturn(3), "The 3 you missed come back in a day.");
});
