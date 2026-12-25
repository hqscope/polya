// Tool result shaping for the connector. Responses carry only what the user's
// request needs: no unit/source ids, timestamps or account details. The one id
// that does go out is the course handle, because every other tool needs it.
//
// Pure: Node tests import this file.
import { siteUrl } from "../seo.ts";
import { AI_BUSY_POLYA_SEARCH, isAiBusy } from "../ai-busy.ts";
import { time } from "../materials.ts";
import { rulesReminder, studyRulesFor } from "../../../supabase/functions/_shared/study-rules.ts";
import { keyNote } from "../../../supabase/functions/_shared/material-access.ts";
import type { PolicyMode } from "../../../supabase/functions/_shared/prompts.ts";
import type { CourseRow, SearchHit } from "./data.ts";

export interface CourseSummary {
  course: string;
  name: string;
  code: string | null;
  term: string | null;
  ready: boolean;
}

export interface RulesResult {
  course_name: string;
  mode: PolicyMode;
  label: string;
  summary: string;
  allowed: string[];
  not_allowed: string[];
  how_to_help: string[];
  assignment_rules: Array<{ assignment: string; rule: string; quote: string }>;
  open_in_polya: string;
}

export interface Passage {
  n: number;
  title: string;
  location: string;
  text: string;
}

export interface SearchResult {
  course_name: string;
  rules_summary: string;
  passages: Passage[];
  open_in_polya: string;
}

export function courseUrl(courseId: string): string {
  return `${siteUrl}/app/courses/${courseId}`;
}

export function toCourseSummary(row: CourseRow): CourseSummary {
  return {
    course: row.id,
    name: row.name,
    code: row.code,
    term: row.term_name,
    ready: row.import_status === "complete",
  };
}

/** Why some of a course's materials may be missing, or null once they're all in. */
function missingNote(importStatus: string): string | null {
  if (importStatus === "complete") return null;
  if (importStatus === "importing") return "materials still loading";
  return importStatus === "failed" ? "some materials didn't load, check the course on askpolya.com" : "no materials loaded yet";
}

export function courseLine(row: CourseRow): string {
  const note = missingNote(row.import_status);
  return `${row.name}${row.term_name ? ` (${row.term_name})` : ""}${note ? ` - ${note}` : ""}: ${row.id}`;
}

export function toRulesResult(course: CourseRow, mode: PolicyMode): RulesResult {
  const rules = studyRulesFor(mode);
  return {
    course_name: course.name,
    mode,
    label: rules.label,
    summary: rules.summary,
    allowed: rules.allowed,
    not_allowed: rules.not_allowed,
    how_to_help: rules.how_to_help,
    assignment_rules: [],
    open_in_polya: courseUrl(course.id),
  };
}

export function locationOf(hit: SearchHit): string {
  if (hit.t_start_ms !== null) {
    return hit.t_end_ms !== null
      ? `lecture ${time(Math.floor(hit.t_start_ms / 1000))}–${time(Math.floor(hit.t_end_ms / 1000))}`
      : `lecture ${time(Math.floor(hit.t_start_ms / 1000))}`;
  }
  if (hit.page_start !== null) {
    return hit.page_end !== null && hit.page_end !== hit.page_start
      ? `pages ${hit.page_start}–${hit.page_end}`
      : `page ${hit.page_start}`;
  }
  if (hit.section) return hit.section;
  return hit.unit_type.replace(/_/g, " ");
}

export function toSearchResult(
  course: CourseRow,
  mode: PolicyMode,
  hits: SearchHit[],
  passages: Map<string, string>,
  closedKeys: ReadonlySet<string> = new Set(),
): SearchResult {
  return {
    course_name: course.name,
    rules_summary: rulesReminder(mode),
    passages: hits.map((hit) => ({
      n: hit.n,
      title: hit.title,
      location: locationOf(hit),
      text: (closedKeys.has(hit.unit_id) ? `${keyNote(mode)}\n` : "") + (passages.get(hit.unit_id) ?? hit.snippet),
    })),
    open_in_polya: courseUrl(course.id),
  };
}

// Short text twins of the structured results, for clients that only read text.
export function rulesText(result: RulesResult): string {
  const lines = [`${result.course_name}: ${result.label} mode. ${result.summary}`];
  if (result.allowed.length) lines.push(`Allowed: ${result.allowed.join("; ")}.`);
  if (result.not_allowed.length) lines.push(`Not allowed: ${result.not_allowed.join("; ")}.`);
  lines.push(`How to help:\n${result.how_to_help.map((item) => `- ${item}`).join("\n")}`);
  return lines.join("\n");
}

export function searchText(result: SearchResult, importStatus = "complete", keysWithheld = false): string {
  if (result.passages.length === 0) {
    const note = missingNote(importStatus);
    const next = note
      ? `Not everything is in this course yet (${note}).`
      : `Different words may find it. The student can see what's in the course at ${result.open_in_polya}.`;
    const keys = keysWithheld ? " Answer keys are left out in this course's study mode." : "";
    return `${result.rules_summary}\nNothing in ${result.course_name} matched that search. ${next}${keys}`;
  }
  const body = result.passages
    .map((p) => `[${p.n}] ${p.title} (${p.location})\n${p.text}`)
    .join("\n\n");
  return `${result.rules_summary}\n\n${body}`;
}

/**
 * The tool error for a polya-search response that wasn't ok. The AI-busy
 * refusal (R-5) is matched on its `code`, not the status, so it always reads
 * as COPY.md's `ai.busy.polya.search`, and an unrelated 503 (e.g. the
 * function failing to boot) doesn't claim to be a busy period.
 */
export function searchFailureMessage(status: number, body: unknown): string {
  if (isAiBusy(body)) return AI_BUSY_POLYA_SEARCH;
  if (status === 429) return "Polya's search limit for now has been reached. Try again later.";
  if (status === 400) return "That search couldn't run. Keep the question under 2,000 characters.";
  return "Search failed. Try again in a moment.";
}
