// The words of a Word or PowerPoint file. The browser takes them out
// (src/lib/office-text.ts) and stores them as JSON, one entry per slide or
// heading, so a citation can name the place. Pure module: no runtime globals.
import { splitTextIntoChunks } from "./chunker.ts";
import { sectionHeading } from "./source-labels.ts";

export interface DocumentSection {
  /** "Slide 4: Bayes rule" or a Word heading. Empty before the first heading. */
  label: string;
  text: string;
}

export const MAX_DOCUMENT_CHARS = 600_000;
export const MAX_DOCUMENT_SECTIONS = 2_000;
/** Room for MAX_DOCUMENT_CHARS in any script, escaped as JSON. */
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const MAX_SECTION_LABEL_CHARS = 100;
export const DOCUMENT_TOO_LONG_MESSAGE =
  "That file has too much text to add at once. Try adding just the parts you need.";

/** The stored sections, or null when the file isn't one the browser could have written. */
export function parseDocument(raw: string): DocumentSection[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const sections = (parsed as { sections?: unknown } | null)?.sections;
  if (!Array.isArray(sections) || sections.length === 0 || sections.length > MAX_DOCUMENT_SECTIONS) return null;
  let chars = 0;
  for (const section of sections) {
    if (typeof section?.label !== "string" || typeof section.text !== "string") return null;
    if (section.label.length > MAX_SECTION_LABEL_CHARS) return null;
    chars += section.text.length;
  }
  return chars > 0 && chars <= MAX_DOCUMENT_CHARS ? sections : null;
}

/** Passages that never span two slides or headings. */
export function documentChunks(title: string, sections: readonly DocumentSection[]) {
  return sections.flatMap(({ label, text }) =>
    splitTextIntoChunks(text).map((chunk) => ({
      text: chunk,
      pageStart: null,
      pageEnd: null,
      heading: label ? sectionHeading(title, label) : title,
    })));
}
