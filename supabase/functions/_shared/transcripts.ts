// Transcript parsing — .txt, Kaltura .json, .vtt, .srt → timed segments.
// Pure module (no runtime globals) so it's Node-testable.
import { sanitizeDbText } from "./db-text.ts";

export interface TranscriptSegment {
  ordinal: number;
  text: string;
  tStartMs: number | null;
  tEndMs: number | null;
}

const PLAIN_MIN_CHARS = 1200;
const PLAIN_MAX_CHARS = 2800;
const SEG_MIN_MS = 45_000;
const SEG_MAX_MS = 120_000;

export function parseTranscript(raw: string, kind: string): TranscriptSegment[] {
  const text = String(raw || "");
  // Sanitize the parsed segments, not the raw file: a JSON transcript carries
  // NULs as "\u0000" escapes that only become real NULs after JSON.parse.
  return parseByKind(text, kind)
    .map((segment) => ({ ...segment, text: sanitizeDbText(segment.text).trim() }))
    .filter((segment) => segment.text.length > 0)
    .map((segment, ordinal) => ({ ...segment, ordinal }));
}

function parseByKind(text: string, kind: string): TranscriptSegment[] {
  switch (kind) {
    case "transcript_json":
      return parseKalturaJson(text);
    case "transcript_vtt":
      return parseCues(text, "vtt");
    case "transcript_srt":
      return parseCues(text, "srt");
    default:
      return parsePlainText(text);
  }
}

// ---- plain .txt: paragraph packing into ~1200–2800 char segments ----
export function parsePlainText(raw: string): TranscriptSegment[] {
  const paragraphs = raw
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .flatMap(wrapParagraph);

  const segments: TranscriptSegment[] = [];
  let buffer = "";
  const flush = () => {
    const trimmed = buffer.trim();
    if (trimmed) segments.push({ ordinal: segments.length, text: trimmed, tStartMs: null, tEndMs: null });
    buffer = "";
  };

  for (const paragraph of paragraphs) {
    if (buffer.length + paragraph.length + 1 > PLAIN_MAX_CHARS && buffer.length >= PLAIN_MIN_CHARS) {
      flush();
    }
    buffer = buffer ? `${buffer}\n${paragraph}` : paragraph;
    if (buffer.length >= PLAIN_MAX_CHARS) flush();
  }
  flush();
  return segments;
}

// A paragraph over the limit (a transcript with no blank lines is one long
// paragraph), cut at the last space that fits, or by length when there is none.
function wrapParagraph(paragraph: string): string[] {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > PLAIN_MAX_CHARS) {
    const space = rest.lastIndexOf(" ", PLAIN_MAX_CHARS);
    const cut = space >= PLAIN_MIN_CHARS ? space : PLAIN_MAX_CHARS;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

// ---- Kaltura .json: defensive walk for timed caption arrays ----
export function parseKalturaJson(raw: string): TranscriptSegment[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  const found: Array<{ start: RawTime | null; end: RawTime | null; text: string }> = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      const text = firstString(obj, ["text", "content", "transcript", "caption"]);
      const start = firstTime(obj, ["startTime", "start", "startMs", "begin"]);
      const end = firstTime(obj, ["endTime", "end", "endMs", "finish"]);
      if (text) found.push({ start, end, text: text.replace(/\s+/g, " ").trim() });
      for (const value of Object.values(obj)) visit(value);
    }
  };
  visit(parsed);

  const scale = timesAreMs(found) ? 1 : 1000;
  const toMs = (time: RawTime | null) => (time ? Math.round(time.value * (time.isMs ? 1 : scale)) : null);
  return mergeCues(
    found.filter((cue) => cue.text).map((cue) => ({ start: toMs(cue.start), end: toMs(cue.end), text: cue.text })),
  );
}

// ---- .vtt / .srt cue parsing ----
export function parseCues(raw: string, format: "vtt" | "srt"): TranscriptSegment[] {
  const body = format === "vtt" ? raw.replace(/^WEBVTT[\s\S]*?(\n\n|\r\n\r\n)/, "") : raw;
  const blocks = body.replace(/\r\n/g, "\n").split(/\n{2,}/);

  const cues: Array<{ start: number | null; end: number | null; text: string }> = [];
  // WebVTT may leave out the hours ("00:01.000").
  const timeLine = /((?:\d{1,3}:)?\d{1,2}:\d{2})[.,](\d{3})\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{2})[.,](\d{3})/;

  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim());
    const timeIdx = lines.findIndex((line) => timeLine.test(line));
    if (timeIdx === -1) continue;
    const match = lines[timeIdx]!.match(timeLine)!;
    const start = hmsToMs(match[1]!, match[2]!);
    const end = hmsToMs(match[3]!, match[4]!);
    const text = lines
      .slice(timeIdx + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text) cues.push({ start, end, text });
  }
  return mergeCues(cues);
}

// Merge short cues into 45–120s segments (close at a sentence end past 45s).
function mergeCues(
  cues: Array<{ start: number | null; end: number | null; text: string }>,
): TranscriptSegment[] {
  if (cues.length === 0) return [];
  const hasTiming = cues.some((cue) => cue.start !== null);
  if (!hasTiming) {
    // No timestamps — fall back to plain packing on the concatenated text.
    return parsePlainText(cues.map((cue) => cue.text).join("\n\n"));
  }

  const segments: TranscriptSegment[] = [];
  let curText = "";
  let curStart: number | null = null;
  let curEnd: number | null = null;

  const flush = () => {
    if (curText.trim()) {
      segments.push({ ordinal: segments.length, text: curText.trim(), tStartMs: curStart, tEndMs: curEnd });
    }
    curText = "";
    curStart = null;
    curEnd = null;
  };

  for (const cue of cues) {
    if (curStart === null) curStart = cue.start;
    curEnd = cue.end ?? curEnd;
    curText = curText ? `${curText} ${cue.text}` : cue.text;

    const elapsed = curStart !== null && curEnd !== null ? curEnd - curStart : 0;
    const endsSentence = /[.!?]["')\]]?$/.test(cue.text);
    if ((elapsed >= SEG_MIN_MS && endsSentence) || elapsed >= SEG_MAX_MS) flush();
  }
  flush();
  return segments;
}

// ---- helpers ----
function firstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}
interface RawTime {
  value: number;
  /** The key names its unit (startMs, endMs), so it is never rescaled. */
  isMs: boolean;
}
function firstTime(obj: Record<string, unknown>, keys: string[]): RawTime | null {
  for (const key of keys) {
    const value = obj[key];
    const isMs = key.endsWith("Ms");
    if (typeof value === "number" && Number.isFinite(value)) return { value, isMs };
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return { value: Number(value), isMs };
  }
  return null;
}
// Kaltura files use seconds or milliseconds without saying which. Decided once
// per file: as seconds, a time over 100,000 is 27 hours in, and a typical cue
// over 10 minutes long isn't a cue, so either means milliseconds.
function timesAreMs(cues: Array<{ start: RawTime | null; end: RawTime | null }>): boolean {
  const unlabeled = cues.flatMap((cue) => [cue.start, cue.end]).filter((time) => time && !time.isMs);
  if (unlabeled.some((time) => time!.value > 100_000)) return true;
  const lengths = cues
    .filter((cue) => cue.start && cue.end && !cue.start.isMs && !cue.end.isMs)
    .map((cue) => cue.end!.value - cue.start!.value)
    .sort((a, b) => a - b);
  return lengths.length > 0 && lengths[Math.floor(lengths.length / 2)]! > 600;
}
/** "h:mm:ss" or "mm:ss", plus milliseconds. */
function hmsToMs(hms: string, millis: string): number {
  return hms.split(":").reduce((total, part) => total * 60 + Number(part), 0) * 1000 + Number(millis);
}
