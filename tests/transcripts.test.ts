import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseKalturaJson,
  parseCues,
  parsePlainText,
  parseTranscript,
} from "../supabase/functions/_shared/transcripts.ts";

test("vtt cues merge into 45-120s segments with timing", () => {
  const vtt = [
    "WEBVTT",
    "",
    "00:00:00.000 --> 00:00:20.000",
    "Today we cover cellular respiration and where the energy comes from.",
    "",
    "00:00:20.000 --> 00:00:50.000",
    "Oxygen is the terminal electron acceptor in the chain.",
    "",
    "00:00:50.000 --> 00:01:20.000",
    "That is why you need to breathe. Next we look at glycolysis.",
    "",
    "00:01:20.000 --> 00:01:40.000",
    "Glycolysis happens in the cytosol.",
  ].join("\n");

  const segments = parseCues(vtt, "vtt");
  assert.ok(segments.length >= 1);
  assert.equal(segments[0]!.tStartMs, 0);
  // first segment closes at a sentence end past 45s (the 50s cue ends "…breathe.")
  assert.ok(segments[0]!.tEndMs !== null && segments[0]!.tEndMs >= 45_000);
  assert.match(segments[0]!.text, /electron acceptor/);
});

test("srt timestamps (comma millis) parse", () => {
  const srt = [
    "1",
    "00:00:01,000 --> 00:00:04,000",
    "Step one of the method.",
    "",
    "2",
    "00:00:04,000 --> 00:00:07,000",
    "Step two of the method.",
  ].join("\n");
  const segments = parseCues(srt, "srt");
  assert.equal(segments.length, 1); // short → merged into one
  assert.equal(segments[0]!.tStartMs, 1000);
});

test("kaltura json walks timed caption arrays (seconds and ms)", () => {
  const json = JSON.stringify({
    captions: [
      { startTime: 5, endTime: 9, text: "Welcome to lecture two." },
      { startTime: 9, endTime: 65, content: "Oxygen accepts electrons at the end of the chain." },
    ],
  });
  const segments = parseKalturaJson(json);
  assert.ok(segments.length >= 1);
  assert.equal(segments[0]!.tStartMs, 5000); // 5s → ms
  assert.match(segments.map((s) => s.text).join(" "), /Oxygen accepts electrons/);
});

test("malformed kaltura json yields no segments (no throw)", () => {
  assert.deepEqual(parseKalturaJson("{not json"), []);
});

test("plain text packs into segments", () => {
  const para = "Cellular respiration releases energy from glucose. ".repeat(40);
  const segments = parsePlainText(`${para}\n\n${para}\n\n${para}`);
  assert.ok(segments.length >= 1);
  assert.equal(segments[0]!.tStartMs, null);
  assert.ok(segments.every((s) => s.text.length <= 2800));
});

test("parseTranscript dispatches on kind", () => {
  assert.equal(parseTranscript("00:00:01,000 --> 00:00:03,000\nHi", "transcript_srt")[0]!.tStartMs, 1000);
  assert.equal(parseTranscript("plain words here", "transcript_txt")[0]!.tStartMs, null);
});

test("a long transcript with no paragraph breaks is split, not kept as one segment", () => {
  const line = "The electron transport chain pumps protons.";
  const text = Array.from({ length: 2_000 }, () => line).join("\n");
  const segments = parseTranscript(text, "transcript_txt");
  assert.ok(segments.length > 20);
  assert.ok(segments.every((s) => s.text.length <= 2800));
  // Nothing is lost, and pieces end between words.
  assert.equal(segments.map((s) => s.text).join(" "), text.replace(/\n/g, " "));
});

test("one unbroken run of characters is still cut to size", () => {
  const segments = parsePlainText("字".repeat(6_000));
  assert.deepEqual(segments.map((s) => s.text.length), [2800, 2800, 400]);
});

test("vtt cue times may leave out the hours", () => {
  const vtt = "WEBVTT\n\n00:01.000 --> 00:04.000\nFirst cue.\n\n59:58.500 --> 01:00:02.000\nPast the hour.";
  const segments = parseTranscript(vtt, "transcript_vtt");
  assert.equal(segments[0]!.tStartMs, 1_000);
  assert.equal(segments.at(-1)!.tEndMs, 3_602_000);
  assert.match(segments.map((s) => s.text).join(" "), /First cue\. Past the hour\./);
});

test("json times use one unit for the whole file", () => {
  const cues = [
    { startTime: 5_000, endTime: 9_000, text: "Early cue." },
    { startTime: 200_000, endTime: 204_000, text: "Later cue." },
  ];
  assert.equal(parseKalturaJson(JSON.stringify(cues))[0]!.tStartMs, 5_000);
  // A short millisecond file has no value over 100,000; its cue lengths give it away.
  assert.equal(parseKalturaJson(JSON.stringify(cues.slice(0, 1)))[0]!.tStartMs, 5_000);
  // startMs / endMs say what they are.
  const ms = parseKalturaJson(JSON.stringify([{ startMs: 500, endMs: 900, text: "Hi." }]));
  assert.deepEqual([ms[0]!.tStartMs, ms[0]!.tEndMs], [500, 900]);
});
