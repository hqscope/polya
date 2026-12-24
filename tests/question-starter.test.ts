import assert from "node:assert/strict";
import test from "node:test";

import { questionStarter, studyGoals } from "../src/lib/question-starter.ts";
import { checkTutorMessage } from "../supabase/functions/_shared/tutor-limits.ts";

test("a reading request asks for the passage and a detail to look for", () => {
  const text = questionStarter("read", "  linear independence  ", "unrelated answer");
  assert.equal(text, "Where do my course materials introduce “linear independence”? Point me to a passage and give me one thing to look for as I read.");
});

test("a practice request waits for an attempt without carrying over another goal’s draft", () => {
  const text = questionStarter("quiz", "f(x) = x²", "my guess");
  assert.equal(text, "Ask me one question about “f(x) = x²” from my course materials. Wait for my attempt before giving feedback.");
});

test("checking an idea requires the learner’s own thinking and preserves line breaks", () => {
  const topic = "速度";
  assert.equal(questionStarter("reason", topic, "  \n"), null);
  const idea = "I think the slope is constant.\nBut the units change.";
  const text = questionStarter("reason", topic, "  " + idea + " ");
  assert.ok(text && text.includes(idea));
  assert.match(text, /Which assumption should I check first/);
});

test("no blank or truncated starter and every supported preview fits the tutor limit", () => {
  for (const { id } of studyGoals) {
    for (const topic of ["", "  ", "a\nb", "x".repeat(141)]) {
      assert.equal(questionStarter(id, topic, "I tried a diagram."), null);
    }
    const longest = questionStarter(id, "a".repeat(140), "b".repeat(600));
    assert.equal(checkTutorMessage(longest), "ok");
  }
  assert.equal(questionStarter("reason", "limits", "b".repeat(601)), null);
});
