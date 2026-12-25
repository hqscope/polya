import { CHAT_IMAGE_MAX_EDGE } from "../../supabase/functions/_shared/chat-images.ts";

export interface Stroke {
  tool: "pen" | "eraser";
  points: [x: number, y: number][];
}
/** Clearing is a mark too, so it can be undone. */
export type SketchMark = Stroke | "clear";
export interface PaperSize {
  width: number;
  height: number;
}

export interface Sketch {
  marks: readonly SketchMark[];
  grid: boolean;
  /** Set by the first stroke, so the drawing keeps its shape when the pad changes size. */
  paper: PaperSize | null;
  /** The version last added to the message, and its photo. */
  added: { path: string; marks: readonly SketchMark[]; grid: boolean } | null;
}

/** The sketch being drawn, and the last one sent, kept in case that message fails. */
export interface SketchPages {
  draft: Sketch;
  sent: Sketch | null;
}

export const BLANK_SKETCH: Sketch = { marks: [], grid: false, paper: null, added: null };

export function visibleStrokes(marks: readonly SketchMark[]): Stroke[] {
  return marks.slice(marks.lastIndexOf("clear") + 1) as Stroke[];
}

export function hasDrawing(sketch: Sketch): boolean {
  return visibleStrokes(sketch.marks).some((stroke) => stroke.tool === "pen");
}

/** The sketch as it stands is already in the message. */
export function isAdded({ added, marks, grid }: Sketch): boolean {
  return added !== null && added.marks === marks && added.grid === grid;
}

export function sketchSent(pages: SketchPages, paths: readonly string[]): SketchPages {
  const { draft } = pages;
  if (!draft.added || !paths.includes(draft.added.path)) return pages;
  return isAdded(draft)
    ? { draft: BLANK_SKETCH, sent: draft }
    : { ...pages, draft: { ...draft, added: null } };
}

export function sketchReturned(pages: SketchPages, paths: readonly string[]): SketchPages {
  const { draft, sent } = pages;
  if (!sent?.added || !paths.includes(sent.added.path) || hasDrawing(draft)) return pages;
  return { draft: sent, sent: null };
}

export function exportSize({ width, height }: PaperSize): PaperSize {
  const scale = CHAT_IMAGE_MAX_EDGE / Math.max(width, height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
