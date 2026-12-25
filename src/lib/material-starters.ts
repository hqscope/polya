import { canReadMaterial } from "../../supabase/functions/_shared/material-access.ts";
import { classifySource, type InventoryKind } from "../../supabase/functions/_shared/study-inventory.ts";
import type { Material } from "./materials.ts";

export type StarterFile = Omit<Material, "created_at">;
type Start = "ideas" | "quiz" | "hint";

export interface MaterialStarter {
  id: string;
  label: string;
  start: Start;
}

const LABEL: Record<Start, string> = {
  ideas: "Go over the main ideas in",
  quiz: "Quiz me on",
  hint: "Get a first hint on",
};

const QUESTION: Record<Start, string> = {
  ideas: "What are the main ideas in this reading? Ask me one question to check my understanding.",
  quiz: "Ask me one question about this reading. Wait for my attempt before giving feedback.",
  hint: "I’m starting this assignment. Ask me what I’ve tried, then give me one hint.",
};

export function starterQuestion(start: string | string[] | undefined): string {
  return QUESTION[start === "quiz" || start === "hint" ? start : "ideas"];
}

const isAssignment = (kind: InventoryKind) => kind === "homework" || kind === "discussion";

/** Up to three first questions about the student's own files: a reading, an
 * assignment and a practice exam when there are any, then whatever is left.
 * Answer keys are left out even in modes that allow them. */
export function materialStarters(files: readonly StarterFile[], mode: string): MaterialStarter[] {
  const usable = files
    .map((file) => ({ file, kind: classifySource(file) }))
    .filter(({ file, kind }) => canReadMaterial(file, "guided") && file.content_role !== "syllabus" &&
      kind !== "solution" && kind !== "syllabus");
  const firsts = [
    usable.find(({ kind }) => kind === "lecture" || kind === "recording" || kind === "reading"),
    usable.find(({ kind }) => isAssignment(kind)),
    usable.find(({ kind }) => kind === "practice_exam"),
  ].filter((row) => row !== undefined);
  const chosen = [...new Set([...firsts, ...usable])].slice(0, 3);
  // Practice mode asks before it explains, so it never opens with a summary.
  let summarized = mode === "practice";
  return chosen.map(({ file, kind }) => {
    let start: Start = "quiz";
    if (isAssignment(kind)) start = "hint";
    else if (kind !== "practice_exam" && !summarized) {
      start = "ideas";
      summarized = true;
    }
    return { id: file.id, start, label: `${LABEL[start]} ${file.title}` };
  });
}
