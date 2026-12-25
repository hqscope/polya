// Labels for where a source sits in a file, shared by the prompt (prompts.ts)
// and the app (src/lib/citations.ts) so the model and the UI describe evidence
// the same way.

export function timeLabel(ms: number | null): string | null {
  if (ms === null) return null;
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** The saved heading of a passage from one slide or section of a file. */
export function sectionHeading(title: string, section: string): string {
  return `${title} › ${section}`;
}

/** "Slide 4: Bayes rule" from a saved heading, or null when it names no section. */
export function sectionOf(title: string | null, heading: string | null): string | null {
  const prefix = sectionHeading(title ?? "", "");
  return title && heading?.startsWith(prefix) ? heading.slice(prefix.length) || null : null;
}

// Honest fallback labels: only claim what we can actually open. An untimed
// transcript is a "transcript passage", never a moment; a chunk is a passage.
export const UNIT_TYPE_LABELS: Record<string, string> = {
  chunk: "passage",
  transcript_segment: "transcript passage",
  procedure: "method",
  procedure_step: "step",
};
