import assert from "node:assert/strict";
import { test } from "node:test";

import { copyInCourse, MAX_OFFICE_BYTES, reviewMaterials, selectedMaterial, uploadNotice, uploadSize } from "../src/lib/material-upload.ts";
import { sourceKindLabel } from "../src/lib/sources.ts";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_TITLE_CHARS, uploadSpecFor } from "../supabase/functions/_shared/upload-checks.ts";

const file = (name: string, size = 42, lastModified = 77) => ({ name, size, lastModified });
const photo = ({ name }: { name: string }) => /\.(?:png|heic)$/i.test(name);

test("mixed selections keep their original order and agree with the registration kinds", () => {
  const names = ["lesson.PdF", "outline.pages", "Recording.txt", "notes.Heic", "talk.Json", "aud.VTT", "sub.srt"];
  const rows = reviewMaterials(names.map((name) => file(name)), photo);
  assert.deepEqual(rows.map((row) => row.file.name), names);
  assert.equal(rows[1]!.included, false);
  assert.match(rows[1]!.message!, /transcript/);
  const approved = rows.filter(selectedMaterial);
  assert.deepEqual(approved.map(({ id }) => id), [0, 2, 3, 4, 5, 6]);
  assert.deepEqual(approved.map(({ material }) => material.kind),
    ["pdf", "transcript_txt", "image", "transcript_json", "transcript_vtt", "transcript_srt"]);
  for (const { material } of approved) assert.equal(material.ext, uploadSpecFor(material.kind)?.ext);
});

test("the file limit is inclusive and large photos get their size check after compression", () => {
  const files = ["at.pdf", "over.pdf", "over.txt", "photo.png", "empty.png", "empty.pdf"].map((name) =>
    file(name, name.startsWith("at.") ? MAX_UPLOAD_BYTES : name.startsWith("empty") ? 0 : MAX_UPLOAD_BYTES + 1));
  const rows = reviewMaterials(files, photo);
  assert.deepEqual(rows.filter(selectedMaterial).map(({ id }) => id), [0, 3]);
  for (const i of [1, 2]) assert.match(rows[i]!.message!, /30 MB/);
  for (const i of [4, 5]) assert.match(rows[i]!.message!, /empty/);
});

test("same metadata marks possible duplicates, with separate controls for each copy", () => {
  const files = [file("notes.pdf"), file("notes.pdf"), file("notes.pdf", 41), file("notes.pdf", 42, 78), file("notes.pdf")];
  const rows = reviewMaterials(files, photo);
  assert.deepEqual(rows.map(({ duplicate }) => duplicate), [false, true, false, false, true]);
  assert.deepEqual(rows.filter(selectedMaterial).map(({ id }) => id), [0, 2, 3]);
  const chosen = rows.map((row) => row.id === 4 ? { ...row, included: true } : row);
  assert.deepEqual(chosen.filter(selectedMaterial).map(({ id }) => id), [0, 2, 3, 4]);
  assert.equal(reviewMaterials([files[0]!], photo)[0]!.duplicate, false);
});

test("empty names, missing and inherited extensions do not reach storage", () => {
  const rows = reviewMaterials([".pdf", "   .srt", "pdf", "x.constructor", "x.__proto__", "a.pdf.exe", "x."].map((n) => file(n)), photo);
  assert.ok(rows.every((row) => row.message && !selectedMaterial({ ...row, included: true })));
  assert.deepEqual(reviewMaterials([], photo), []);
});

test("the display title matches registration even for photos without extensions and long names", () => {
  const rows = reviewMaterials([file("Photo"), file(" foo \n   bar.2.PDF"), file("x".repeat(300) + ".vtt")], () => true);
  assert.deepEqual(rows[0]!.material, { title: "Photo", kind: "image", ext: "jpg" });
  assert.deepEqual(rows[1]!.material, { title: "foo bar.2", kind: "pdf", ext: "pdf" });
  assert.equal(rows[2]!.material!.title.length, MAX_UPLOAD_TITLE_CHARS);
});

test("original selection sizes match the displayed limit", () => {
  assert.deepEqual([0, 1, 99, 2048, 1.5 * 1048576, MAX_UPLOAD_BYTES].map(uploadSize),
    ["0 bytes", "1 byte", "99 bytes", "2 KB", "1.5 MB", "30 MB"]);
});

test("Word and PowerPoint files are accepted whatever their pictures weigh, and old ones say what to do", () => {
  const rows = reviewMaterials([
    file("Week 2.PPTX", MAX_UPLOAD_BYTES * 3), file("notes.docx"), file("huge.pptx", MAX_OFFICE_BYTES + 1),
    file("old.doc"), file("old.ppt"), file("macro.docm"),
  ], photo);
  assert.deepEqual(rows.filter(selectedMaterial).map(({ material }) => material),
    [{ title: "Week 2", kind: "document", ext: "json" }, { title: "notes", kind: "document", ext: "json" }]);
  assert.match(rows[2]!.message!, /200 MB/);
  for (const i of [3, 4]) assert.match(rows[i]!.message!, /\.docx, \.pptx or PDF/);
  assert.match(rows[5]!.message!, /Choose a PDF, Word/);
});

test("the note after an upload follows the file from reading to ready, or says it couldn't be read", () => {
  const notes = { title: "Homework 3", status: "parsing" };
  assert.match(uploadNotice([notes]), /Added “Homework 3”\. Polya is reading it now/);
  assert.match(uploadNotice([{ title: "Homework 3" }]), /reading it now/);
  assert.equal(uploadNotice([{ ...notes, status: "ready" }]), "“Homework 3” is ready.");
  for (const status of ["failed", "skipped", "needs_ocr"]) {
    assert.match(uploadNotice([{ ...notes, status }]), /couldn’t read “Homework 3”/, status);
  }

  const held = { ...notes, status: "queued", wait: "in about 5 hours" };
  assert.equal(uploadNotice([held]), "Added “Homework 3”. Polya is busy right now and will read it in about 5 hours.");
  assert.match(uploadNotice([held, { title: "Slides", status: "ready" }]), /will read the rest in about 5 hours/);

  const slides = { title: "Slides", status: "ready" };
  assert.match(uploadNotice([notes, slides]), /Added 2 files\. Polya is reading them now/);
  assert.equal(uploadNotice([slides, slides]), "Your 2 files are ready.");
  assert.match(uploadNotice([slides, { title: "Scan", status: "skipped" }]), /couldn’t read “Scan”/);
});

test("a file already in the course is found by its contents, not its name", async () => {
  const saved = [
    { course_id: "stat", title: "Lecture 7", status: "ready", content_sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824" },
    { course_id: "stat", title: "Broken scan", status: "failed", content_sha256: "486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7" },
  ];
  // Only the query calls this lookup makes.
  const db = {
    from() {
      let rows = saved;
      const query = {
        select: () => query,
        eq: (key: keyof (typeof saved)[number], value: string) => ((rows = rows.filter((row) => row[key] === value)), query),
        neq: (key: keyof (typeof saved)[number], value: string) => ((rows = rows.filter((row) => row[key] !== value)), query),
        limit: () => query,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      };
      return query;
    },
  } as unknown as Parameters<typeof copyInCourse>[0];
  assert.equal(await copyInCourse(db, "stat", new Blob(["hello"])), "Lecture 7");
  assert.equal(await copyInCourse(db, "bio", new Blob(["hello"])), null);
  assert.equal(await copyInCourse(db, "stat", new Blob(["world"])), null, "a file that couldn't be read can be sent again");
  assert.equal(await copyInCourse(db, "stat", new Blob(["hello!"])), null);
});

test("files are labelled in a student's words", () => {
  assert.deepEqual(["pdf", "html", "image", "transcript_srt"].map((kind) => sourceKindLabel(kind)), ["PDF", "Web page", "Photo", "Transcript"]);
  assert.equal(sourceKindLabel("transcript_vtt", "canvas_media"), "Video");
});
