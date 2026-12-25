import { sourceLocation } from "./citations.ts";
import type { TutorSource } from "@/lib/sse";
import type { PublicPart } from "../../supabase/functions/_shared/study-questions.ts";

export interface MissedQuestion {
  id: string;
  number: number;
  stem: string;
  parts: PublicPart[];
}

// Copied field by field, so an answer or solution on the row can't come along.
function promptPart(part: PublicPart): PublicPart {
  switch (part.kind) {
    case "numeric": return { kind: part.kind, prompt: part.prompt };
    case "free_response": return { kind: part.kind, prompt: part.prompt, points: part.points };
    default: return { kind: part.kind, prompt: part.prompt, options: part.options };
  }
}

export function missedQuestion({ id, stem, parts }: Omit<MissedQuestion, "number">, number: number): MissedQuestion {
  return { id, number, stem, parts: parts.map(promptPart) };
}

/** Where to look, as text for paper. Answer keys are left out. */
export function sourceLines(sources: readonly TutorSource[]): string[] {
  return [...new Set(sources.filter((source) => !source.closed).map((source) => `${source.title}, ${sourceLocation(source)}`))];
}
