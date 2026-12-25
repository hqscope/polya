import type { TutorSource } from "@/lib/sse";
import { timeLabel, UNIT_TYPE_LABELS } from "../../supabase/functions/_shared/source-labels.ts";

export { timeLabel };

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "cite"; n: number };

// Split assistant prose into text runs and [n] citation markers so the UI can
// render inline citation pills (port of the extension's answer-render concept).
export function segmentCitations(text: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /\[(\d{1,2})\]/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      segments.push({ kind: "text", text: text.slice(last, match.index) });
    }
    segments.push({ kind: "cite", n: Number(match[1]) });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    segments.push({ kind: "text", text: text.slice(last) });
  }
  return segments;
}

export const KEY_OPENS_IN = "Answer keys open in Open and Review mode.";

/** The first three files behind an answer, once each at the best passage. */
export function foundReadings(sources: readonly TutorSource[]): TutorSource[] {
  return sources.filter((source, i) => !source.closed && sources.findIndex((s) => s.source_id === source.source_id) === i).slice(0, 3);
}

/** The source to check an answer against: one the student can open, when there is one. */
export function sourceToCheck(sources: readonly TutorSource[] = []): TutorSource | undefined {
  return sources.find((source) => !source.closed) ?? sources[0];
}

// Short human label for a source's location (page range or transcript time).
export function sourceLocation(source: TutorSource): string {
  if (source.t_start_ms !== null) {
    const start = timeLabel(source.t_start_ms);
    const end = timeLabel(source.t_end_ms);
    return end ? `${start}–${end}` : (start ?? "transcript passage");
  }
  if (source.page_start !== null) {
    return source.page_end && source.page_end !== source.page_start
      ? `p.${source.page_start}–${source.page_end}`
      : `p.${source.page_start}`;
  }
  if (source.section) return source.section;
  return UNIT_TYPE_LABELS[source.unit_type] ?? source.unit_type.replace("_", " ");
}
