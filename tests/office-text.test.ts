import assert from "node:assert/strict";
import { test } from "node:test";

import { leftOutNote, OfficeFileError, readingOrder, readOfficeFile } from "../src/lib/office-text.ts";
import { docx, pptx, rels, shape, xml, XmlParser, zip } from "./helpers/office-file.ts";

Object.assign(globalThis, { DOMParser: XmlParser });

const run = (text: string, properties = "") => `<w:r><w:rPr>${properties}</w:rPr><w:t>${text}</w:t></w:r>`;
const para = (inner: string, properties = "") => `<w:p><w:pPr>${properties}</w:pPr>${inner}</w:p>`;
const styled = (style: string, text: string) => para(run(text), `<w:pStyle w:val="${style}"/>`);
const listed = (id: number, level: number, text: string) =>
  para(run(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`);
const refuses = (file: Blob, message: RegExp) =>
  assert.rejects(readOfficeFile(file), (error) => error instanceof OfficeFileError && message.test(error.message));

test("a Word file is split at its headings, with lists, tables and notes kept readable", async () => {
  const { sections } = await readOfficeFile(docx(
    para(run("Before any heading.")) +
      styled("H1", "Bayes rule") + styled("H2", "Setup") +
      para(run("Read this") + '<w:r><w:footnoteReference w:id="2"/></w:r>') +
      listed(1, 0, "First") + listed(1, 1, "Inner") + listed(1, 1, "Inner again") + listed(1, 0, "Second") + listed(2, 0, "Dot") +
      styled("H1", "Priors") +
      `<w:tbl>${[["Event", "Prior"], ["Rain", "0.2"]].map((cells) =>
        `<w:tr>${cells.map((cell) => `<w:tc>${para(run(cell))}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`,
    {
      "word/_rels/document.xml.rels": rels(["styles", "styles.xml"], ["numbering", "numbering.xml"], ["footnotes", "footnotes.xml"]),
      "word/styles.xml": xml("w:styles",
        '<w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="H2"><w:basedOn w:val="H1"/></w:style>'),
      "word/numbering.xml": xml("w:numbering",
        '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>' +
          '<w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1%2)"/></w:lvl></w:abstractNum>' +
          '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>' +
          '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>'),
      "word/footnotes.xml": xml("w:footnotes", `<w:footnote w:id="2">${para(run("See chapter 3."))}</w:footnote>`),
    },
  ));
  assert.deepEqual(sections, [
    { label: "", text: "Before any heading." },
    {
      label: "Setup",
      text: "Bayes rule\n\nSetup\n\nRead this (note 1)\n\n1. First\n  1a) Inner\n  1b) Inner again\n2. Second\n- Dot",
    },
    { label: "Priors", text: "Priors\n\nEvent | Prior\nRain | 0.2" },
    { label: "Notes", text: "(note 1) See chapter 3." },
  ]);
});

test("deleted and hidden text stays out, and pictures and equations are counted", async () => {
  const box = (text: string) => `<w:txbxContent>${para(run(text))}</w:txbxContent>`;
  const out = await readOfficeFile(docx(
    para(run("Kept ") + `<w:ins>${run("added")}</w:ins><w:del><w:r><w:delText>gone</w:delText></w:r></w:del>` +
      run("secret", "<w:vanish/>") + "<w:r><w:instrText>HYPERLINK http://x.test</w:instrText></w:r>") +
      para(`${run("Energy is ")}<m:oMath><m:r><m:t>mc2</m:t></m:r></m:oMath>`) +
      para('<w:r><w:drawing><docPr descr="A [Venn] diagram"/><pic/></w:drawing></w:r>') +
      para(`<w:r><mc:AlternateContent><mc:Choice><w:drawing>${box("In a box")}</w:drawing></mc:Choice>` +
        `<mc:Fallback><w:pict>${box("In a box")}</w:pict></mc:Fallback></mc:AlternateContent></w:r>`),
  ));
  assert.equal(out.sections[0]!.text,
    "Kept added\n\nEnergy is [Equation left out]\n\n[Picture left out: A Venn diagram]\n\nIn a box");
  assert.match(leftOutNote(out), /^1 picture and 1 equation were left out\. .*PDF/);
});

test("slides keep their numbers, reading order and labeled speaker notes", async () => {
  const out = await readOfficeFile(pptx([
    {
      shapes: shape(["Right"], { at: [500, 200, 400, 400] }) + shape(["Left"], { at: [0, 200, 400, 400] }) +
        shape(["Bayes rule"], { at: [0, 0, 900, 100], place: "title" }) + shape(["7"], { place: "sldNum" }),
      notes: "Slow down here.",
    },
    { shapes: shape(["Not shown"]), attributes: 'show="0"' },
    { shapes: shape(["One", "Two"], { place: "body" }) + shape(["a", "b"], { bullet: '<a:buAutoNum type="arabicPeriod"/>' }) },
  ]));
  assert.deepEqual(out.sections, [
    { label: "Slide 1: Bayes rule", text: "Bayes rule\n\nLeft\n\nRight" },
    { label: "Slide 1, speaker notes", text: "Speaker notes for slide 1:\nSlow down here." },
    { label: "Slide 3", text: "- One\n- Two\n\n1. a\n2. b" },
  ]);
  assert.equal(leftOutNote(out), "1 hidden slide was left out.");
});

test("handwriting drawn in Word or PowerPoint is counted as left out", async () => {
  const ink = '<mc:AlternateContent><mc:Choice Requires="p14"><p:contentPart/></mc:Choice><mc:Fallback><p:pic/></mc:Fallback></mc:AlternateContent>';
  const slides = await readOfficeFile(pptx([{ shapes: shape(["Work through the posterior"]) + ink }]));
  assert.equal(slides.sections[0]!.text, "Work through the posterior\n\n[Picture left out]");
  assert.match(leftOutNote(slides), /^1 picture was left out/);

  const page = await readOfficeFile(docx(para(run("Work through the posterior")) + para("<w:r><w:drawing><contentPart/></w:drawing></w:r>")));
  assert.equal(page.pictures, 1);
});

test("two columns with their own headings read one column at a time", () => {
  const item = (name: string, x: number, y: number, h: number) => ({ name, box: { x, y, w: 400, h } });
  const read = readingOrder([item("right text", 500, 200, 400), item("left text", 0, 200, 400), item("left head", 0, 100, 60), item("right head", 500, 100, 60)]);
  assert.deepEqual(read.map(({ name }) => name), ["left head", "left text", "right head", "right text"]);
});

test("a deck of over a hundred slides is read whole, and one over the limit is refused", async () => {
  const deck = (count: number) => pptx(Array.from({ length: count }, (_, i) => ({ shapes: shape([`Topic ${i + 1}`], { place: "title" }) })));
  const { sections } = await readOfficeFile(deck(140));
  assert.equal(sections.length, 140);
  assert.equal(sections.at(-1)!.label, "Slide 140: Topic 140");
  await refuses(deck(301), /over 300 slides/);
});

test("files that can't be read say why", async () => {
  const ole = (name: string) => {
    const bytes = new Uint8Array(2048);
    bytes.set([0xd0, 0xcf, 0x11, 0xe0]);
    bytes[30] = 9;
    bytes.set(Buffer.from(name, "utf16le"), 512);
    return new Blob([bytes]);
  };
  await refuses(ole("EncryptedPackage"), /password/);
  await refuses(ole("WordDocument"), /older Word or PowerPoint/);
  await refuses(docx(para(run("x")), {}, { encrypted: true }), /password/);
  await refuses(docx(para("")), /no text/);
  await refuses(docx(para("<w:r><w:drawing><pic/></w:drawing></w:r>")), /all pictures/);
  await refuses(zip({ "hello.txt": "hi" }), /doesn't look like/);
  await refuses(new Blob(["%PDF-1.4"]), /damaged/);
  const whole = docx(para(run("Enough words to be read as a file.")));
  await refuses(whole.slice(0, whole.size - 60), /damaged/);
  await refuses(docx("<w:p>"), /damaged/);
});

test("hostile files are stopped before they fill memory or reach out", async () => {
  const words = para(run("Enough words to be read as a file."));
  await refuses(docx("<!DOCTYPE w:document [<!ENTITY x SYSTEM 'http://x.test'>]><w:document>&x;</w:document>"), /damaged/);
  await refuses(docx(words, {}, { size: 100 * 1024 * 1024 }), /too large/);
  await refuses(docx("a".repeat(5_000_000), {}, { size: 1000 }), /damaged/);
  await refuses(zip(Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`${i}`, ""]))), /too large/);
  await refuses(docx(Array.from({ length: 700 }, () => para(run("x".repeat(1000)))).join("")), /too much text/);
  const linked = docx(words, { "word/_rels/document.xml.rels": rels(["styles", "http://x.test/styles.xml", true]) });
  assert.equal((await readOfficeFile(linked)).sections.length, 1);
});
