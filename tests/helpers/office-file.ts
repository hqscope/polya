// Test-only: writes the ZIP inside a Word or PowerPoint file, and stands in for
// the browser's DOMParser with the few DOM members office-text.ts reads.
import { crc32, deflateRawSync } from "node:zlib";

interface Tamper {
  encrypted?: boolean;
  /** Claimed unpacked size, whatever the real one is. */
  size?: number;
}

export function zip(parts: Record<string, string>, tamper: Tamper = {}): Blob {
  const files: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const path = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(tamper.encrypted ? 1 : 0, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(data), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(tamper.size ?? data.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    files.push(local, path, packed);
    list.push(entry, path);
    offset += 30 + path.length + packed.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Blob([Buffer.concat([...files, directory, end])]);
}

const OFFICE = "http://schemas.openxmlformats.org";
const NAMESPACES = [
  `xmlns:w="${OFFICE}/wordprocessingml/2006/main"`,
  `xmlns:p="${OFFICE}/presentationml/2006/main"`,
  `xmlns:a="${OFFICE}/drawingml/2006/main"`,
  `xmlns:m="${OFFICE}/officeDocument/2006/math"`,
  `xmlns:mc="${OFFICE}/markup-compatibility/2006"`,
  `xmlns:r="${OFFICE}/officeDocument/2006/relationships"`,
].join(" ");

export function rels(...links: [type: string, target: string, external?: boolean][]): string {
  return `<Relationships xmlns="${OFFICE}/package/2006/relationships">${links.map(([type, target, external], i) =>
    `<Relationship Id="rId${i + 1}" Type="${OFFICE}/officeDocument/2006/relationships/${type}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;
}

export const xml = (root: string, body: string, attributes = "") =>
  `<?xml version="1.0" encoding="UTF-8"?><${root} ${NAMESPACES} ${attributes}>${body}</${root}>`;

export function docx(body: string, more: Record<string, string> = {}, tamper?: Tamper): Blob {
  return zip({
    "_rels/.rels": rels(["officeDocument", "word/document.xml"]),
    "word/document.xml": body.startsWith("<!") ? body : xml("w:document", `<w:body>${body}</w:body>`),
    ...more,
  }, tamper);
}

/** One slide for each entry: its shapes, and optional attributes and notes. */
export function pptx(slides: { shapes: string; attributes?: string; notes?: string }[]): Blob {
  const parts: Record<string, string> = {
    "_rels/.rels": rels(["officeDocument", "ppt/presentation.xml"]),
    "ppt/presentation.xml": xml("p:presentation",
      `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst>`),
    "ppt/_rels/presentation.xml.rels": rels(...slides.map((_, i): [string, string] => ["slide", `slides/slide${i + 1}.xml`])),
  };
  const page = (root: string, shapes: string, attributes?: string) =>
    xml(root, `<p:cSld><p:spTree>${shapes}</p:spTree></p:cSld>`, attributes);
  slides.forEach(({ shapes, attributes, notes }, i) => {
    parts[`ppt/slides/slide${i + 1}.xml`] = page("p:sld", shapes, attributes);
    if (notes) {
      parts[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels(["notesSlide", `../notesSlides/notesSlide${i + 1}.xml`]);
      parts[`ppt/notesSlides/notesSlide${i + 1}.xml`] = page("p:notes", shape([notes], { place: "body" }));
    }
  });
  return zip(parts);
}

export function shape(
  paragraphs: string[],
  { at, place, bullet = "" }: { at?: [number, number, number, number]; place?: string; bullet?: string } = {},
): string {
  const frame = at ? `<a:xfrm><a:off x="${at[0]}" y="${at[1]}"/><a:ext cx="${at[2]}" cy="${at[3]}"/></a:xfrm>` : "";
  return `<p:sp><p:nvSpPr><p:cNvPr id="1" name="x"/><p:nvPr>${place ? `<p:ph type="${place}"/>` : ""}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${frame}</p:spPr><p:txBody>${paragraphs.map((text) =>
      `<a:p><a:pPr>${bullet}</a:pPr><a:r><a:t>${text}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`;
}

class El {
  children: El[] = [];
  text: (string | El)[] = [];
  attributes: { localName: string; namespaceURI: string | null; value: string }[] = [];
  localName: string;
  namespaceURI: string | null;
  constructor(localName: string, namespaceURI: string | null) {
    this.localName = localName;
    this.namespaceURI = namespaceURI;
  }
  get textContent(): string {
    return this.text.map((part) => (typeof part === "string" ? part : part.textContent)).join("");
  }
  getElementsByTagNameNS(_: string, name: string): El[] {
    return this.children.flatMap((el) => [...(el.localName === name ? [el] : []), ...el.getElementsByTagNameNS(_, name)]);
  }
}

const unescape = (text: string) =>
  text.replace(/&(lt|gt|amp|quot|apos);/g, (_, name) => ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" })[name as "lt"]);

/** Well-formed XML only; anything else comes back as the browser's parsererror. */
export class XmlParser {
  parseFromString(source: string): { documentElement: El } {
    const top = new El("", null);
    const open: { el: El; names: Map<string, string> }[] = [{ el: top, names: new Map() }];
    let at = 0;
    for (const match of source.matchAll(/<(\/?)([\w.:-]+)((?:\s+[\w.:-]+="[^"]*")*)\s*(\/?)>/g)) {
      const parent = open.at(-1)!;
      parent.el.text.push(unescape(source.slice(at, match.index)));
      at = match.index + match[0].length;
      const [, closing, name, attributes, empty] = match;
      if (closing) {
        open.pop();
        continue;
      }
      const pairs = [...attributes!.matchAll(/([\w.:-]+)="([^"]*)"/g)].map((pair) => [pair[1]!, unescape(pair[2]!)] as const);
      const names = new Map(parent.names);
      for (const [key, value] of pairs) if (key.startsWith("xmlns")) names.set(key.slice(6), value);
      const split = (full: string) => full.includes(":") ? full.split(":") as [string, string] : ["", full] as const;
      const [prefix, local] = split(name!);
      const el = new El(local, names.get(prefix) ?? null);
      el.attributes = pairs.map(([key, value]) => {
        const [space, localName] = split(key);
        return { localName, namespaceURI: (space && names.get(space)) || null, value };
      });
      parent.el.children.push(el);
      parent.el.text.push(el);
      if (!empty) open.push({ el, names });
    }
    const whole = open.length === 1 && top.children.length === 1 && at === source.trimEnd().length;
    return { documentElement: whole ? top.children[0]! : new El("parsererror", null) };
  }
}
