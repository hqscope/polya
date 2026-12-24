import assert from "node:assert/strict";
import test from "node:test";

import { materialPrompt } from "../src/lib/material-prompt.ts";
import { TUTOR_MESSAGE_MAX_CHARS } from "../supabase/functions/_shared/tutor-limits.ts";

const prompt = "What detail supports the main idea?";

test("only an empty box or a pristine reading seed can take a prompt directly", () => {
  const seed = "Help me with this passage.";
  const use = { action: "use", text: prompt };
  assert.deepEqual(materialPrompt("", prompt, false), use);
  assert.deepEqual(materialPrompt(seed, prompt, true), use);
  // Even text identical to the seed can be a restored or edited question.
  assert.deepEqual(materialPrompt(seed, prompt, false), { action: "append", text: seed + "\n\n" + prompt });
});

test("an addition preserves the latest draft exactly, including whitespace and existing breaks", () => {
  const draft = "  Is 速度 the same as velocity?  ";
  for (const count of [0, 1, 2, 3]) {
    const text = draft + "\n".repeat(count);
    assert.deepEqual(materialPrompt(text, prompt, false), {
      action: "append", text: draft + "\n".repeat(Math.max(2, count)) + prompt,
    });
  }
  assert.deepEqual(materialPrompt(" ", prompt, false), { action: "append", text: " \n\n" + prompt });
});

test("a prompt cannot be added twice even after more typing", () => {
  assert.deepEqual(materialPrompt(prompt, prompt, false), { action: "duplicate" });
  assert.deepEqual(materialPrompt("I think…\n\n" + prompt + "\nAnother thought.", prompt, false), { action: "duplicate" });
});

test("the complete edit must fit the draft limit including the paragraph break", () => {
  const draft = "a".repeat(TUTOR_MESSAGE_MAX_CHARS - prompt.length - 2);
  assert.deepEqual(materialPrompt(draft, prompt, false), { action: "append", text: draft + "\n\n" + prompt });
  assert.deepEqual(materialPrompt(" " + draft, prompt, false), { action: "too_long" });
});
