import { isAnswerKeyLike } from "./content-roles.ts";

export interface KeySignals {
  title?: string | null;
  module_name?: string | null;
  folder_path?: string | null;
  content_role?: string | null;
}

interface AccessFields extends KeySignals {
  status: string;
  title: string;
  content_role: string;
}

/** By role, and by name too: older imports hold files named as a key but tagged as ordinary material. */
export function isKey(source: KeySignals): boolean {
  return source.content_role === "solution_key" ||
    isAnswerKeyLike({ title: source.title, moduleName: source.module_name, folderPath: source.folder_path });
}

// Two questions about an answer key, asked here for every surface:
//             the student opens it   an assistant reads it
//   Open              yes                    yes
//   Guided            no                     yes, to check the student's work
//   Practice          no                     no
//   Review            yes                    yes
// A mode that isn't known counts as Practice.
export function allowsKeys(mode: string | null | undefined): boolean {
  return mode === "open" || mode === "review";
}

export function assistantReadsKeys(mode: string | null | undefined): boolean {
  return allowsKeys(mode) || mode === "guided";
}

/** The student can't open, preview or be shown this. */
export function keyIsClosed(source: KeySignals, mode: string | null | undefined): boolean {
  return !allowsKeys(mode) && isKey(source);
}

/** No assistant gets this either. */
export function keyIsWithheld(source: KeySignals, mode: string | null | undefined): boolean {
  return !assistantReadsKeys(mode) && isKey(source);
}

export function canReadMaterial(source: AccessFields, mode: string | null | undefined): boolean {
  if (source.status !== "ready") return false;
  if (!["material", "syllabus", "assignment", "solution_key"].includes(source.content_role)) return false;
  return !keyIsClosed(source, mode);
}

/** What a student sees in place of a key's name, passage and link. */
export function closedKeyLabel(mode: string | null | undefined): string {
  return `Answer key, closed in ${mode === "guided" ? "Guided" : "Practice"}`;
}

/** Goes right beside a key's passage wherever an assistant reads one the student can't open. */
export const KEY_CHECK_ONLY =
  "ANSWER KEY, for checking only. The student can't open this in Guided mode. Use it to check their work and get answers right. Before they've shown their own attempt at the problem, don't quote it, state its answers or walk through it. Say that a key exists and that it opens in Open and Review mode if they ask.";

/** The same, for assistants that name their sources in words. */
export function keyNote(mode: string | null | undefined): string {
  return `${KEY_CHECK_ONLY} If you cite it, write only "${closedKeyLabel(mode)}".`;
}
