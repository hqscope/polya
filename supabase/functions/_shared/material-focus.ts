import { allowsKeys } from "./material-access.ts";
import type { RetrievedUnit } from "./retrieval-types.ts";

export interface MaterialFocus {
  source_id: string;
  unit_id?: string;
}

export interface MaterialSelection extends MaterialFocus {
  title: string;
  /** What the student calls it, such as "Homework". */
  noun: string;
  page?: number;
}

const ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export function isRecordId(input: unknown): input is string {
  return typeof input === "string" && ID.test(input);
}

/** Only identities cross the client boundary. The server supplies title, text and policy. */
export function parseFocus(input: unknown): MaterialFocus | null {
  if (!input || typeof input !== "object" || !("source_id" in input) || !isRecordId(input.source_id)) return null;
  if (Object.keys(input).some((key) => key !== "source_id" && key !== "unit_id")) return null;
  const focus: MaterialFocus = { source_id: input.source_id };
  if ("unit_id" in input) {
    if (!isRecordId(input.unit_id)) return null;
    focus.unit_id = input.unit_id;
  }
  return focus;
}

export function materialRoles(mode: string) {
  const roles = ["material", "syllabus", "assignment"];
  if (allowsKeys(mode)) roles.push("solution_key");
  return roles;
}

export const FOCUS_TYPES = ["chunk", "transcript_segment"];

/** A selected passage always leads. Mix in matching chunks, then nearby context.
 * Preserve the selected source even for broad questions with no keyword hits. */
export function focusedEvidence(
  focus: MaterialFocus,
  title: string,
  mode: string,
  matches: RetrievedUnit[],
  surrounding: RetrievedUnit[],
): RetrievedUnit[] {
  const roles = materialRoles(mode);
  const visible = (unit: RetrievedUnit) => unit.source_id === focus.source_id &&
    FOCUS_TYPES.includes(unit.unit_type) && roles.includes(unit.content_role) && unit.content.trim().length > 0;
  const context = surrounding.filter(visible);
  const anchor = focus.unit_id ? context.find((unit) => unit.unit_id === focus.unit_id) : null;
  if (focus.unit_id && !anchor) return [];
  if (anchor) context.sort((a, b) => Math.abs(a.ordinal - anchor.ordinal) - Math.abs(b.ordinal - anchor.ordinal));
  const ordered = anchor ? [anchor, ...context.slice(0, 3), ...matches, ...context] : [...matches, ...context];
  const result = new Map<string, RetrievedUnit>();
  for (const unit of ordered) {
    if (!visible(unit) || result.has(unit.unit_id)) continue;
    result.set(unit.unit_id, { ...unit, title, score: 1 / (result.size + 1) });
    if (result.size === 8) break;
  }
  return [...result.values()];
}

/** Plain, bounded terms for websearch_to_tsquery, without raw query operators. */
export function materialTerms(message: string) {
  const words = message.normalize("NFKC").toLowerCase().match(/[\p{L}\d]{2,50}/gu) ?? [];
  const stop = new Set(["and", "the", "this", "that", "what", "does", "can", "you", "how", "explain", "from", "for", "me", "or", "with"]);
  return [...new Set(words.filter((word) => !stop.has(word)))].slice(0, 10).join(" OR ");
}
