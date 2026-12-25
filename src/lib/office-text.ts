// Takes the words out of a Word or PowerPoint file, in the student's browser.
// Nothing in the file runs or loads: parts are parsed as inert XML, a part with
// a document type (where entities live) is refused, and links are never opened.
import {
  DOCUMENT_TOO_LONG_MESSAGE,
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENT_SECTIONS,
  type DocumentSection,
} from "../../supabase/functions/_shared/document-text.ts";
import { damaged, OfficeFileError, openZip, tooLarge, workClock } from "./office-zip.ts";

export { OfficeFileError };

const MAX_SLIDES = 300;
const NO_TEXT = "There's no text in this file.";
const ONLY_PICTURES = "This file is all pictures or equations, with no text to read. Save it as a PDF and add that instead.";
const NOT_OFFICE = "This doesn't look like a Word or PowerPoint file. Save it as .docx, .pptx or PDF, then add that.";
const TOO_MANY_SLIDES = `This file has over ${MAX_SLIDES} slides. Split it, then add the parts you need.`;

export interface OfficeText {
  sections: DocumentSection[];
  pictures: number;
  equations: number;
  hiddenSlides: number;
}

// ---- XML ---------------------------------------------------------------------

// Files saved as "strict" Office XML use other addresses for the same names.
function prefix(uri: string): string {
  if (uri.includes("/wordprocessingml/")) return "w:";
  if (uri.includes("/presentationml/")) return "p:";
  if (/\/drawingml\/(?:2006\/)?main$/.test(uri)) return "a:";
  if (uri.endsWith("/math")) return "m:";
  return uri.includes("/markup-compatibility/") ? "mc:" : "";
}

const prefixes = new Map<string, string>();
function tag(el: Element): string {
  const uri = el.namespaceURI ?? "";
  let found = prefixes.get(uri);
  if (found === undefined) prefixes.set(uri, found = prefix(uri));
  return found + el.localName;
}

// A shape can come in two versions, for new and old Office. Read only the first.
function* children(el: Element): Generator<Element> {
  for (const next of el.children) {
    if (tag(next) !== "mc:AlternateContent") yield next;
    else if (next.children[0]) yield* children(next.children[0]);
  }
}

function child(el: Element | undefined, ...path: string[]): Element | undefined {
  let found = el;
  for (const name of path) found = found && [...children(found)].find((next) => tag(next) === name);
  return found;
}

const all = (el: Element, name: string) => [...children(el)].filter((next) => tag(next) === name);
const inside = (el: Element, name: string) => [...el.getElementsByTagNameNS("*", name)];

const isRelation = (a: Attr) => a.namespaceURI?.endsWith("/relationships") ?? false;
const attr = (el: Element | undefined, name: string): string | undefined =>
  el && [...el.attributes].find((a) => a.localName === name && !isRelation(a))?.value;

const isOn = (el: Element | undefined) => el !== undefined && !/^(0|false|off)$/.test(attr(el, "val") ?? "");

function whole(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}
const depth = (raw: string | undefined) => Math.min(8, Math.max(0, whole(raw, 0)));

// ---- Shared by both kinds of file ----------------------------------------------

const ROMAN: [number, string][] = [
  [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
  [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];

/** The nth marker of a list, in Word's or PowerPoint's name for its style. */
function marker(n: number, style: string): string {
  if (n < 1 || n > 1000) return String(n);
  let text = String(n);
  if (/letter|alpha/i.test(style)) text = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26));
  else if (/roman/i.test(style)) {
    text = "";
    for (const [value, sign] of ROMAN) for (; n >= value; n -= value) text += sign;
  }
  return /^(upper|alphaUc|romanUc)/.test(style) ? text.toUpperCase() : text;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function short(text: string): string {
  const line = oneLine(text);
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

type Relations = Map<string, { type: string; target: string }>;

const relationOf = (relations: Relations, type: string) =>
  [...relations.values()].find((relation) => relation.type === type)?.target;

class Office {
  readonly sections: DocumentSection[] = [];
  pictures = 0;
  equations = 0;
  hiddenSlides = 0;
  readonly pause: () => Promise<void>;
  private readonly readPart: Awaited<ReturnType<typeof openZip>>;
  private chars = 0;

  constructor(readPart: Awaited<ReturnType<typeof openZip>>, pause: () => Promise<void>) {
    this.readPart = readPart;
    this.pause = pause;
  }

  async xml(part: string): Promise<Element | null> {
    const bytes = await this.readPart(part);
    if (!bytes) return null;
    const encoding = bytes[0] === 0xff || (bytes[0] === 0x3c && bytes[1] === 0) ? "utf-16le"
      : bytes[0] === 0xfe || (bytes[0] === 0 && bytes[1] === 0x3c) ? "utf-16be"
      : "utf-8";
    const text = new TextDecoder(encoding).decode(bytes).replace(/^<\?xml[^>]*\?>/, "");
    if (text.includes("<!DOCTYPE")) throw damaged();
    await this.pause();
    const root = new DOMParser().parseFromString(text, "application/xml").documentElement;
    if (!root || root.localName === "parsererror" || inside(root, "parsererror").length) throw damaged();
    return root;
  }

  /** What a part links to inside the file, by id. Links to the web are left out. */
  async relations(part: string): Promise<Relations> {
    const slash = part.lastIndexOf("/") + 1;
    const root = await this.xml(`${part.slice(0, slash)}_rels/${part.slice(slash)}.rels`);
    const found: Relations = new Map();
    for (const el of root?.children ?? []) {
      const target = attr(el, "Target");
      if (!target || attr(el, "TargetMode") === "External") continue;
      const folders = target.startsWith("/") ? [] : part.split("/").slice(0, -1);
      for (const step of target.split("/")) {
        if (step === "..") folders.pop();
        else if (step && step !== ".") folders.push(step);
      }
      found.set(attr(el, "Id") ?? "", { type: attr(el, "Type")?.split("/").at(-1) ?? "", target: folders.join("/") });
    }
    return found;
  }

  picture(alt = ""): string {
    this.pictures++;
    const text = short(alt.replace(/[[\]]/g, ""));
    return `[Picture left out${text && `: ${text}`}]`;
  }

  equation(): string {
    this.equations++;
    return "[Equation left out]";
  }

  add(label: string, text: string) {
    const clean = text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!clean) return;
    this.sections.push({ label, text: clean });
    this.chars += clean.length;
    if (this.chars > MAX_DOCUMENT_CHARS || this.sections.length > MAX_DOCUMENT_SECTIONS) {
      throw new OfficeFileError(DOCUMENT_TOO_LONG_MESSAGE);
    }
  }

  /** Letters and digits, not counting the marks for what was left out. */
  letters(): number {
    return this.sections.reduce((sum, { text }) =>
      sum + (text.replace(/\[(Picture|Equation) left out[^\]]*\]/g, "").match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);
  }
}

// ---- Word ------------------------------------------------------------------------

interface Style {
  based?: string;
  heading?: boolean;
  list?: Element;
}

interface ListLevel {
  start: number;
  style: string;
  text: string;
}

interface Block {
  text: string;
  heading?: boolean;
  /** List items and table rows sit on neighboring lines. */
  tight?: boolean;
}

function outline(properties: Element | undefined): boolean | undefined {
  const level = child(properties, "w:outlineLvl");
  return level && whole(attr(level, "val"), 9) < 9;
}

class Word {
  private readonly styles = new Map<string, Style>();
  private readonly shapes = new Map<string, Map<number, ListLevel>>();
  private readonly lists = new Map<string, { shape: string; restarts: [number, number][] }>();
  private readonly counts = new Map<string, number[]>();
  private readonly begun = new Set<string>();
  private readonly noteText = new Map<string, Element>();
  private readonly notes: Element[] = [];
  private readonly office: Office;

  constructor(office: Office) {
    this.office = office;
  }

  async read(part: string, root: Element) {
    const { office } = this;
    const body = child(root, "w:body");
    if (!body) throw damaged();
    const relations = await office.relations(part);
    const open = async (type: string) => {
      const target = relationOf(relations, type);
      return (target && await office.xml(target)) || null;
    };
    this.readStyles(await open("styles"));
    this.readLists(await open("numbering"));
    for (const kind of ["footnote", "endnote"]) {
      const notes = await open(`${kind}s`);
      if (notes) for (const el of all(notes, `w:${kind}`)) this.noteText.set(kind + attr(el, "id"), el);
    }

    let label = "";
    let blocks: Block[] = [];
    const flush = () => {
      const text = blocks.map((block, i) =>
        (i === 0 ? "" : block.tight && blocks[i - 1]!.tight ? "\n" : "\n\n") + block.text);
      office.add(label, text.join(""));
      blocks = [];
    };
    for await (const block of this.blocks(body)) {
      if (block.heading) {
        // A heading straight under another one starts no passage of its own.
        if (blocks.some((before) => !before.heading)) flush();
        label = short(block.text);
      }
      blocks.push(block);
    }
    flush();

    const notes: string[] = [];
    for (let i = 0; i < this.notes.length; i++) {
      const text: string[] = [];
      for await (const block of this.blocks(this.notes[i]!)) text.push(block.text);
      notes.push(`(note ${i + 1}) ${text.join("\n")}`);
    }
    office.add("Notes", notes.join("\n"));
  }

  private readStyles(root: Element | null) {
    for (const el of root ? all(root, "w:style") : []) {
      const properties = child(el, "w:pPr");
      const named = /^(heading [1-9]|title)$/i.test(attr(child(el, "w:name"), "val") ?? "");
      this.styles.set(attr(el, "styleId") ?? "", {
        based: attr(child(el, "w:basedOn"), "val"),
        heading: named || outline(properties),
        list: child(properties, "w:numPr"),
      });
    }
  }

  private readLists(root: Element | null) {
    if (!root) return;
    for (const el of all(root, "w:abstractNum")) {
      this.shapes.set(attr(el, "abstractNumId") ?? "", new Map(all(el, "w:lvl").map((level) => [depth(attr(level, "ilvl")), {
        start: whole(attr(child(level, "w:start"), "val"), 1),
        style: attr(child(level, "w:numFmt"), "val") ?? "decimal",
        text: attr(child(level, "w:lvlText"), "val") ?? "",
      }])));
    }
    for (const el of all(root, "w:num")) {
      this.lists.set(attr(el, "numId") ?? "", {
        shape: attr(child(el, "w:abstractNumId"), "val") ?? "",
        restarts: all(el, "w:lvlOverride").flatMap((over) => {
          const start = child(over, "w:startOverride");
          return start ? [[depth(attr(over, "ilvl")), whole(attr(start, "val"), 1)] as [number, number]] : [];
        }),
      });
    }
  }

  /** A property from a paragraph's style, or from the styles that one builds on. */
  private styled<K extends "heading" | "list">(id: string | undefined, key: K): Style[K] {
    for (let hops = 0; id !== undefined && hops < 12; hops++) {
      const style = this.styles.get(id);
      if (style?.[key] !== undefined) return style[key];
      id = style?.based;
    }
  }

  private listMark(numbering: Element | undefined): { mark: string; level: number } | null {
    const id = attr(child(numbering, "w:numId"), "val") ?? "";
    const list = this.lists.get(id);
    if (!list) return null;
    const level = depth(attr(child(numbering, "w:ilvl"), "val"));
    const levels = this.shapes.get(list.shape);
    const shape = levels?.get(level);
    if (!levels || !shape || shape.style === "bullet") return { mark: "-", level };

    const counts = this.counts.get(list.shape) ?? [];
    this.counts.set(list.shape, counts);
    if (!this.begun.has(id)) {
      this.begun.add(id);
      for (const [at, start] of list.restarts) counts[at] = start - 1;
    }
    counts[level] = (counts[level] ?? shape.start - 1) + 1;
    counts.length = level + 1;
    const mark = shape.text.replace(/%([1-9])/g, (_, digit) => {
      const at = Number(digit) - 1;
      const { start, style } = levels.get(at) ?? shape;
      return marker(counts[at] ?? start, style);
    });
    return { mark, level };
  }

  private async *blocks(parent: Element): AsyncGenerator<Block> {
    for (const el of children(parent)) {
      await this.office.pause();
      const name = tag(el);
      if (name === "w:p") yield* this.paragraph(el);
      else if (name === "w:tbl") yield* this.table(el);
      else if (["w:sdt", "w:sdtContent", "w:ins", "w:customXml"].includes(name)) yield* this.blocks(el);
      else if (name === "m:oMathPara" || name === "m:oMath") yield { text: this.office.equation() };
    }
  }

  private async *paragraph(el: Element): AsyncGenerator<Block> {
    const properties = child(el, "w:pPr");
    const style = attr(child(properties, "w:pStyle"), "val");
    const boxes: Element[] = [];
    const text = this.inline(el, boxes).trim();
    if (text) {
      const heading = outline(properties) ?? this.styled(style, "heading") ?? false;
      const item = this.listMark(child(properties, "w:numPr") ?? this.styled(style, "list"));
      const indent = heading || !item ? "" : "  ".repeat(item.level);
      yield { text: indent + (item?.mark ? `${item.mark} ` : "") + text, heading, tight: item !== null && !heading };
    }
    for (const box of boxes) for await (const block of this.blocks(box)) yield { ...block, heading: false };
  }

  private async rows(parent: Element): Promise<Block[][][]> {
    const rows: Block[][][] = [];
    for (const row of children(parent)) {
      if (tag(row) === "w:sdt" || tag(row) === "w:sdtContent") rows.push(...await this.rows(row));
      if (tag(row) !== "w:tr") continue;
      const cells: Block[][] = [];
      for (const next of children(row)) {
        const cell = tag(next) === "w:sdt" ? child(next, "w:sdtContent", "w:tc") : next;
        if (!cell || tag(cell) !== "w:tc") continue;
        const blocks: Block[] = [];
        for await (const block of this.blocks(cell)) blocks.push(block);
        cells.push(blocks);
      }
      rows.push(cells);
    }
    return rows;
  }

  private async *table(el: Element): AsyncGenerator<Block> {
    const rows = await this.rows(el);
    // A table that only places things on the page reads as ordinary text.
    const long = (cell: Block[]) => cell.reduce((sum, { text }) => sum + text.length, 0) > 600;
    const layout = rows.every((cells) => cells.length < 2) || rows.some((cells) => cells.some(long));
    for (const cells of rows) {
      if (layout) {
        for (const cell of cells) yield* cell;
        continue;
      }
      const line = cells.map((cell) => oneLine(cell.map(({ text }) => text).join(" ")));
      if (line.some(Boolean)) yield { text: line.join(" | "), tight: true };
    }
  }

  private inline(el: Element, boxes: Element[]): string {
    let out = "";
    for (const next of children(el)) {
      switch (tag(next)) {
        case "w:t": out += next.textContent; break;
        case "w:tab": out += "\t"; break;
        case "w:br":
        case "w:cr": out += "\n"; break;
        case "w:noBreakHyphen": out += "-"; break;
        case "w:sym": out += "[symbol]"; break;
        case "w:footnoteReference": out += this.note(`footnote${attr(next, "id")}`); break;
        case "w:endnoteReference": out += this.note(`endnote${attr(next, "id")}`); break;
        case "m:oMath":
        case "m:oMathPara": out += this.office.equation(); break;
        case "w:drawing":
        case "w:pict":
        case "w:object": out += this.graphic(next, boxes); break;
        case "w:r":
          // Hidden text doesn't show in Word, so it isn't part of the reading.
          if (!isOn(child(next, "w:rPr", "w:vanish"))) out += this.inline(next, boxes);
          break;
        case "w:pPr":
        case "w:rPr":
        case "w:del":
        case "w:moveFrom":
        case "w:instrText":
        case "w:rt": break;
        default: out += this.inline(next, boxes);
      }
    }
    return out;
  }

  private note(id: string): string {
    const el = this.noteText.get(id);
    if (!el) return "";
    this.noteText.delete(id);
    return ` (note ${this.notes.push(el)})`;
  }

  /** Text boxes are read after their paragraph. Plain lines and shapes say nothing. */
  private graphic(el: Element, boxes: Element[]): string {
    let shown = false;
    let equation = false;
    let alt: string | undefined;
    const look = (parent: Element) => {
      for (const next of children(parent)) {
        const name = next.localName;
        if (name === "txbxContent") boxes.push(next);
        else {
          if (name === "docPr") alt = attr(next, "descr");
          if (name === "OLEObject") equation = /^Equation/i.test(attr(next, "ProgID") ?? "");
          if (["pic", "imagedata", "chart", "relIds", "contentPart"].includes(name)) shown = true;
          look(next);
        }
      }
    };
    look(el);
    if (equation) return this.office.equation();
    return shown ? this.office.picture(alt) : "";
  }
}

// ---- PowerPoint --------------------------------------------------------------------

export interface Box { x: number; y: number; w: number; h: number }
interface Item { text: string; box: Box | null }

function boxOf(frame: Element | undefined): Box | null {
  const off = child(frame, "a:off");
  const ext = child(frame, "a:ext");
  if (!off || !ext) return null;
  return {
    x: whole(attr(off, "x"), 0), y: whole(attr(off, "y"), 0),
    w: whole(attr(ext, "cx"), 0), h: whole(attr(ext, "cy"), 0),
  };
}

// Whether two spans share more than a sliver of the smaller one.
const share = (a: number, aLength: number, b: number, bLength: number) =>
  Math.min(a + aLength, b + bLength) - Math.max(a, b) > 0.2 * Math.min(aLength, bLength);

function comesBefore(a: Box, b: Box): boolean {
  const column = share(a.x, a.w, b.x, b.w);
  const row = share(a.y, a.h, b.y, b.h);
  return column !== row && (column ? a.y < b.y : a.x < b.x);
}

// The file keeps shapes in the order they were drawn, which is usually, but not
// always, how they read. Keep that order except where a shape sits above
// another in its column, or left of it in its row.
export function readingOrder<T extends { box: Box | null }>(items: T[]): T[] {
  if (items.length > 100) return items;
  const left = [...items];
  const out: T[] = [];
  while (left.length) {
    const next = left.findIndex(({ box }) =>
      !box || !left.some((other) => other.box && other.box !== box && comesBefore(other.box, box)));
    out.push(...left.splice(Math.max(0, next), 1));
  }
  return out;
}

/** What kind of placeholder a shape fills, if any. */
function placeOf(shape: Element): string | undefined {
  const el = child(shape, "p:nvSpPr", "p:nvPr", "p:ph");
  return el && (attr(el, "type") ?? "obj");
}

class Slides {
  private readonly office: Office;

  constructor(office: Office) {
    this.office = office;
  }

  async read(part: string, root: Element) {
    const { office } = this;
    const relations = await office.relations(part);
    const list = child(root, "p:sldIdLst");
    const slides = list ? all(list, "p:sldId") : [];
    if (slides.length > MAX_SLIDES) throw new OfficeFileError(TOO_MANY_SLIDES);
    // PowerPoint can number the first slide something other than 1.
    const first = whole(attr(root, "firstSlideNum"), 1);
    for (const [i, el] of slides.entries()) {
      const id = [...el.attributes].find(isRelation)?.value ?? "";
      const path = relations.get(id)?.target;
      const slide = path && await office.xml(path);
      if (!path || !slide) throw damaged();
      if (/^(0|false)$/.test(attr(slide, "show") ?? "")) {
        office.hiddenSlides++;
        continue;
      }
      const name = `Slide ${first + i}`;
      const { title, text } = this.slide(slide);
      office.add(title ? `${name}: ${short(title)}` : name, text);
      const notes = relationOf(await office.relations(path), "notesSlide");
      const page = notes && await office.xml(notes);
      const spoken = page ? this.notes(page) : "";
      if (spoken) office.add(`${name}, speaker notes`, `Speaker notes for slide ${first + i}:\n${spoken}`);
    }
  }

  private slide(root: Element): { title: string; text: string } {
    const tree = child(root, "p:cSld", "p:spTree");
    if (!tree) throw damaged();
    const titleShape = all(tree, "p:sp").find((shape) => /^(title|ctrTitle)$/.test(placeOf(shape) ?? ""));
    const title = titleShape ? this.lines(child(titleShape, "p:txBody"), false) : "";
    const rest = this.items(tree, titleShape).map((item) => item.text);
    return { title, text: [title, ...rest].filter(Boolean).join("\n\n") };
  }

  private notes(root: Element): string {
    const tree = child(root, "p:cSld", "p:spTree");
    const body = tree && all(tree, "p:sp").find((shape) => placeOf(shape) === "body");
    return this.lines(child(body, "p:txBody"), false);
  }

  private items(tree: Element, title?: Element): Item[] {
    const items = [...children(tree)].filter((el) => el !== title).map((el): Item => {
      const details = [...children(el)].find((next) => next.localName.startsWith("nv"));
      const drawn = child(details, "p:cNvPr");
      const alt = attr(drawn, "descr");
      if (/^(1|true)$/.test(attr(drawn, "hidden") ?? "")) return { text: "", box: null };
      switch (tag(el)) {
        case "p:sp": return { text: this.shape(el), box: boxOf(child(el, "p:spPr", "a:xfrm")) };
        case "p:pic": return { text: this.office.picture(alt), box: boxOf(child(el, "p:spPr", "a:xfrm")) };
        // Handwriting.
        case "p:contentPart": return { text: this.office.picture(alt), box: null };
        case "p:graphicFrame": return { text: this.graphic(el, alt), box: boxOf(child(el, "p:xfrm")) };
        case "p:grpSp": return {
          text: this.items(el).map((item) => item.text).join("\n"),
          box: boxOf(child(el, "p:grpSpPr", "a:xfrm")),
        };
        default: return { text: "", box: null };
      }
    });
    return readingOrder(items.filter((item) => item.text));
  }

  private shape(el: Element): string {
    const place = placeOf(el) ?? "";
    // The date, footer and slide number repeat on every slide.
    if (["dt", "ftr", "sldNum"].includes(place)) return "";
    // The main text of a slide takes its bullets from the design, so the slide
    // itself doesn't say it has them.
    return this.lines(child(el, "p:txBody"), place === "body" || place === "obj");
  }

  private graphic(el: Element, alt?: string): string {
    const table = child(el, "a:graphic", "a:graphicData", "a:tbl");
    if (table) {
      return all(table, "a:tr")
        .map((row) => all(row, "a:tc").map((cell) => oneLine(this.lines(child(cell, "a:txBody"), false))))
        .filter((cells) => cells.some(Boolean))
        .map((cells) => cells.join(" | "))
        .join("\n");
    }
    const equation = inside(el, "oleObj").some((object) => /^Equation/i.test(attr(object, "progId") ?? ""));
    return equation ? this.office.equation() : this.office.picture(alt);
  }

  private lines(body: Element | undefined, bulleted: boolean): string {
    const paragraphs = (body ? all(body, "a:p") : []).flatMap((el) => {
      const text = this.inline(el).trim();
      return text ? [{ text, properties: child(el, "a:pPr") }] : [];
    });
    const counts: number[] = [];
    return paragraphs.map(({ text, properties }) => {
      const level = depth(attr(properties, "lvl"));
      const numbered = child(properties, "a:buAutoNum");
      counts.length = Math.min(counts.length, numbered ? level + 1 : level);
      if (numbered) {
        const n = counts[level] = (counts[level] ?? whole(attr(numbered, "startAt"), 1) - 1) + 1;
        const style = attr(numbered, "type") ?? "";
        const mark = marker(n, style) + (style.includes("Paren") ? ")" : ".");
        return `${"  ".repeat(level)}${style.endsWith("ParenBoth") ? "(" : ""}${mark} ${text}`;
      }
      const bullet = child(properties, "a:buChar") ?? child(properties, "a:buBlip") ??
        (bulleted && paragraphs.length > 1 && !child(properties, "a:buNone"));
      return bullet ? `${"  ".repeat(level)}- ${text}` : text;
    }).join("\n");
  }

  private inline(el: Element): string {
    let out = "";
    for (const next of children(el)) {
      const name = tag(next);
      if (name === "a:t") out += next.textContent;
      else if (name === "a:br") out += "\n";
      else if (name === "m:oMath" || name === "m:oMathPara") out += this.office.equation();
      else out += this.inline(next);
    }
    return out;
  }
}

// ---- The whole file ------------------------------------------------------------------

async function read(file: Blob): Promise<OfficeText> {
  const pause = workClock();
  const office = new Office(await openZip(file, pause), pause);
  const main = relationOf(await office.relations(""), "officeDocument");
  const root = main && await office.xml(main);
  if (!main || !root) throw new OfficeFileError(NOT_OFFICE);
  if (tag(root) === "w:document") await new Word(office).read(main, root);
  else if (tag(root) === "p:presentation") await new Slides(office).read(main, root);
  else throw new OfficeFileError(NOT_OFFICE);

  const { sections, pictures, equations, hiddenSlides } = office;
  const letters = office.letters();
  if (letters === 0 || (letters < 20 && pictures > 0)) {
    throw new OfficeFileError(pictures + equations ? ONLY_PICTURES : NO_TEXT);
  }
  return { sections, pictures, equations, hiddenSlides };
}

export async function readOfficeFile(file: Blob): Promise<OfficeText> {
  try {
    return await read(file);
  } catch (error) {
    // Nesting deep enough to run out of stack only comes from a broken or hostile file.
    throw error instanceof RangeError ? tooLarge() : error;
  }
}

/** Says what Polya's copy doesn't have, or "" when nothing is missing. */
export function leftOutNote({ pictures, equations, hiddenSlides }: OfficeText): string {
  const counts: [number, string][] = [[pictures, "picture"], [equations, "equation"], [hiddenSlides, "hidden slide"]];
  const parts = counts.filter(([n]) => n > 0).map(([n, name]) => `${n} ${name}${n === 1 ? "" : "s"}`);
  if (!parts.length) return "";
  const list = [parts.slice(0, -1).join(", "), parts.at(-1)].filter(Boolean).join(" and ");
  const tip = pictures + equations > 0 ? " To include pictures and equations, save the file as a PDF and add that." : "";
  return `${list} ${pictures + equations + hiddenSlides === 1 ? "was" : "were"} left out.${tip}`;
}
