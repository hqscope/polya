import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { missedQuestion, sourceLines } from "../src/lib/missed-questions.ts";
import type { TutorSource } from "../src/lib/sse.ts";

const source = (over: Partial<TutorSource>): TutorSource => ({
  n: 1, unit_id: "u", source_id: "s", title: "Lecture 4", unit_type: "page", page_start: 3, page_end: 3,
  t_start_ms: null, t_end_ms: null, snippet: "The answer is 42", ...over,
});

test("a printed question holds the prompt and choices, never an answer, a score or a solution", () => {
  const graded = {
    id: "q1", stem: "Roll a die.", topic_id: "t", explanation: "SECRET", sources: [source({})],
    key: { answers: ["SECRET"], explanation: "SECRET" }, attempt: { responses: ["SECRET"], score: 0 },
    parts: [
      { kind: "numeric", prompt: "P(6)?", answer: "SECRET" },
      { kind: "mc", prompt: "Pick one", options: ["A", "B"], correct: "SECRET" },
      { kind: "free_response", prompt: "Explain", points: 4, model_answer: "SECRET", rubric: ["SECRET"] },
    ],
  };
  const printed = missedQuestion(graded as never, 7);
  assert.deepEqual(printed, {
    id: "q1", number: 7, stem: "Roll a die.",
    parts: [
      { kind: "numeric", prompt: "P(6)?" },
      { kind: "mc", prompt: "Pick one", options: ["A", "B"] },
      { kind: "free_response", prompt: "Explain", points: 4 },
    ],
  });
  assert.doesNotMatch(JSON.stringify(printed), /SECRET/);
});

test("sources print as a name and a place, once each, with answer keys left out and no passage", () => {
  assert.deepEqual(sourceLines([
    source({}), source({ n: 2, unit_id: "u2" }), source({ n: 3, page_start: 9, page_end: 10 }),
    source({ n: 4, title: "Answer key", closed: true }),
  ]), ["Lecture 4, p.3", "Lecture 4, p.9–10"]);
  assert.deepEqual(sourceLines([]), []);
});

test("printing closes answer keys whatever the course mode", () => {
  const action = readFileSync(new URL("../src/components/study/question-sources.ts", import.meta.url), "utf8");
  const print = action.slice(action.indexOf("function printSources"));
  assert.match(print, /closeKeySources\(supabase, "guided"/);
  assert.match(print, /\.eq\("user_id", user\.id\)/);
});
