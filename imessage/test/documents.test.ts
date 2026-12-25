import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PDFDocument } from "pdf-lib";

import type { SupabaseClient } from "@supabase/supabase-js";

import { attachmentName, chooseDocument, extractPage, isSendOutput, pickDocument, queryTerms, scoreTitle, studentPdfs, type DocumentMatch, type StudentPdf } from "../agent/lib/documents.ts";

const doc = (id: string, title: string): DocumentMatch => ({ id, title, storage_path: `u/${id}.pdf`, page_count: 30, course_id: "c" });
const rows = [doc("a", "Lecture-04-Wed-Sept-2.pdf"), doc("b", "Lecture-14-Fri-Oct-2.pdf"), doc("c", "Week 2 Lab 1 Handout.pdf")];

describe("send_document matching", () => {
  it("keeps meaningful words", () => assert.deepEqual(queryTerms("lecture 4 slide 7"), ["lecture", "4", "7"]));
  it("matches numbers as whole numbers", () => {
    assert.ok(scoreTitle("Lecture-04-Wed", ["lecture", "4"]) > 0);
    assert.equal(scoreTitle("Lecture-14-Fri", ["lecture", "4"]), 0);
  });
  it("picks the one document, by title words or id", () => {
    assert.equal((pickDocument(rows, "lecture 4") as DocumentMatch).id, "a");
    assert.equal((pickDocument(rows, "lab 1 handout") as DocumentMatch).id, "c");
    assert.equal((pickDocument(rows, "b") as DocumentMatch).id, "b");
  });
  it("returns candidates when ambiguous and nothing when unknown", () => {
    assert.equal((pickDocument(rows, "lecture") as DocumentMatch[]).length, 2);
    assert.deepEqual(pickDocument(rows, "quantum"), []);
  });
  it("picks an exact title next to longer ones that contain it", () => {
    const course = [doc("m", "Midterm 1.pdf"), doc("s", "Midterm 1 Solutions.pdf"), doc("l", "Lecture 4.pdf"), doc("d", "Lecture 4 Slides.pdf")];
    assert.equal((pickDocument(course, "midterm 1") as DocumentMatch).id, "m");
    assert.equal((pickDocument(course, "Midterm 1.pdf") as DocumentMatch).id, "m");
    assert.equal((pickDocument(course, "midterm 1 solutions") as DocumentMatch).id, "s");
    assert.equal((pickDocument(course, "lecture 4 slides") as DocumentMatch).id, "d");
    assert.equal((pickDocument(course, "the midterm") as DocumentMatch[]).length, 2);
  });
  it("names the attachment", () => {
    assert.equal(attachmentName("Lecture-04-Wed-Sept-2.pdf", 7), "Lecture-04-Wed-Sept-2-p7.pdf");
    assert.equal(attachmentName("Week 2 Lab 1 Handout.pdf", null), "Week-2-Lab-1-Handout.pdf");
  });
});

describe("answer keys by text", () => {
  const pdf = (id: string, title: string, mode: StudentPdf["mode"], extra: Partial<StudentPdf> = {}): StudentPdf => ({
    ...doc(id, title), mode, content_role: "material", module_name: null, folder_path: null, ...extra,
  });
  const key = { content_role: "solution_key" };

  it("never sends one in Guided or Practice, however it's asked for", () => {
    for (const mode of ["guided", "practice"] as const) {
      for (const course of [
        [pdf("k", "PS4 key.pdf", mode, key)],
        [pdf("k", "ps4_solutions.pdf", mode)],
        [pdf("k", "ps4.pdf", mode, { folder_path: "Files/Solutions" })],
      ]) {
        for (const ask of ["ps4", "k"]) {
          const result = chooseDocument(course, ask);
          assert.equal("status" in result && result.status, "withheld", `${mode} ${course[0]!.title} ${ask}`);
          assert.ok(!JSON.stringify(result).includes(course[0]!.title));
        }
      }
    }
  });

  it("sends it in Open and Review, like the course library", () => {
    for (const mode of ["open", "review"] as const) {
      assert.equal((chooseDocument([pdf("k", "ps4_solutions.pdf", mode, key)], "ps4 solutions") as StudentPdf).id, "k");
    }
  });

  it("doesn't list one among several matches", () => {
    const course = [pdf("a", "Midterm 1 Red.pdf", "guided"), pdf("b", "Midterm 1 Blue.pdf", "guided"), pdf("k", "Midterm 1 Red key.pdf", "guided", key)];
    const result = chooseDocument(course, "midterm 1");
    assert.deepEqual("status" in result && result.candidates?.map((c) => c.source_id), ["a", "b"]);
    assert.equal((chooseDocument([course[0]!, course[2]!], "midterm 1") as StudentPdf).id, "a");
  });

  it("goes by each course's own mode", () => {
    const course = [pdf("g", "Exam solutions.pdf", "guided", key), pdf("o", "Quiz solutions.pdf", "open", key)];
    assert.equal((chooseDocument(course, "quiz solutions") as StudentPdf).id, "o");
    assert.equal((chooseDocument(course, "exam solutions") as { status: string }).status, "withheld");
  });

  it("says when the page doesn't exist", () => {
    assert.equal((chooseDocument([pdf("a", "Lecture 4.pdf", "guided")], "lecture 4", 99) as { status: string }).status, "no_page");
  });
});

describe("a file being replaced", () => {
  it("is offered once, as the version still in the course", async () => {
    const found = [{ ...doc("old", "Lecture 7.pdf"), canvas_id: null }, { ...doc("new", "Lecture 7.pdf"), canvas_id: "replaces:old" }];
    const from = (table: string) => {
      const query: object = new Proxy({}, {
        get: (_, name) => name === "then"
          ? (done: (value: unknown) => void) => done({ data: table === "polya_sources" ? found : [], error: null })
          : () => query,
      });
      return query;
    };
    const pdfs = await studentPdfs({ from } as unknown as SupabaseClient, "student");
    assert.deepEqual(pdfs.map((pdf) => pdf.id), ["old"]);
  });
});

describe("page extraction", () => {
  it("cuts one page and refuses pages that don't exist", async () => {
    const src = await PDFDocument.create();
    for (let i = 0; i < 3; i++) src.addPage([200 + i, 200]);
    const bytes = await src.save();
    const one = await extractPage(bytes, 2);
    assert.ok(one);
    const out = await PDFDocument.load(one!);
    assert.equal(out.getPageCount(), 1);
    assert.equal(out.getPage(0).getWidth(), 201);
    assert.equal(await extractPage(bytes, 9), null);
  });
});

describe("isSendOutput", () => {
  it("accepts only https sends", () => {
    assert.equal(isSendOutput({ status: "sending", url: "https://x/y", filename: "a.pdf", page: 2, title: "t" }), true);
    assert.equal(isSendOutput({ status: "sending", url: "http://x/y", filename: "a.pdf", page: null, title: "t" }), false);
    assert.equal(isSendOutput({ status: "not_found" }), false);
  });
});
