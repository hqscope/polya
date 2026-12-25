import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { citationExcerpt } from "../src/lib/citation-reader.ts";
import { answerSample, SAMPLE_LADDER, SAMPLE_PROBLEM, SAMPLE_REPLIES, sampleNumber } from "../src/lib/sample-lesson.ts";
import { PUBLIC_PATHS } from "../src/lib/seo.ts";
import { stripHtmlToText } from "../supabase/functions/_shared/canvas.ts";

const lecture = stripHtmlToText(
  readFileSync(new URL("../fixtures/demo-course/pages/lecture-15-hardy-weinberg.html", import.meta.url), "utf8"),
);

test("every citation in the sample opens on one exact line of the lecture", () => {
  for (const { content, sources = [] } of SAMPLE_REPLIES) {
    const cited = new Set([...content.matchAll(/\[(\d)\]/g)].map((match) => Number(match[1])));
    assert.deepEqual([...cited].sort(), sources.map((source) => source.n), content);
    for (const source of sources) assert.ok(citationExcerpt(lecture, source.snippet), source.snippet);
  }
});

test("the sample's numbers follow from the problem", () => {
  assert.match(SAMPLE_PROBLEM, /\b9%/);
  const q = Math.sqrt(0.09);
  const p = 1 - q;
  const reaches = (value: number, words: RegExp) => assert.match(answerSample(value.toFixed(4)).message.content, words);
  reaches(q, /0\.3 is \\\(q\\\)/);
  reaches(p, /0\.7 is \\\(p\\\)/);
  reaches(p * q, /p \\times q/);
  reaches(p * p, /0\.49 is \\\(p\^2\\\)/);
  reaches(1 - p * p, /at least one copy of the a allele/);
  reaches(1 - q * q, /doesn't show the phenotype/);
  assert.equal(answerSample((2 * p * q).toFixed(4)).solved, true);
});

test("only the right answer finishes the problem, and nothing before it gives the answer away", () => {
  for (const text of ["42%", "42", "0.42", ".42", " 42 % ", "0,42"]) assert.equal(answerSample(text).solved, true, text);
  for (const text of ["0.42%", "41", "30%", "142", "tell me the answer", "42 or 48", ""]) {
    assert.equal(answerSample(text).solved, false, text);
  }
  for (const message of SAMPLE_REPLIES) {
    if (message !== answerSample("42%").message) assert.doesNotMatch(message.content, /0\.42|42%/);
  }
  assert.equal(SAMPLE_LADDER.length, 4);
});

test("words get a plain note that the sample only reads a number", () => {
  assert.equal(sampleNumber("about 42%"), null);
  assert.match(answerSample("why is it 2pq?").message.content, /only reads a number/);
  assert.match(answerSample("63%").message.content, /isn't one of them/);
});

test("finding q or p skips the step the student has already done", () => {
  assert.equal(answerSample("0.3").rung, 2);
  assert.equal(answerSample("9%").rung, 0);
});

test("the sample page is in the sitemap", () => {
  assert.ok((PUBLIC_PATHS as readonly string[]).includes("/try"));
});

test("saying you're stuck in words gets the next step until the steps run out", () => {
  for (const text of ["i dont know", "I don't know", "I don’t know", "idk", "help", "I'm stuck", "hint please", "no idea"]) {
    assert.equal(answerSample(text, 1).message, SAMPLE_LADDER[1], text);
    assert.equal(answerSample(text, 1).rung, 2, text);
  }
  assert.match(answerSample("idk", SAMPLE_LADDER.length).message.content, /only reads a number/);
  assert.match(answerSample("why is it 2pq?", 1).message.content, /only reads a number/);
});
