export interface ReviewNote {
  prompt: string;
  correction: string;
}

export function hasReviewNote(note: ReviewNote | undefined): boolean {
  return !!note && (note.prompt.trim() !== "" || note.correction.trim() !== "");
}

// The file contains only the learner's writing. Renumber it independently of
// the assessment and keep the corrections below all the recall prompts.
export function buildReviewSheet(notes: readonly (ReviewNote | undefined)[]): { count: number; text: string } {
  const written = notes.filter((note) => note !== undefined).filter(hasReviewNote);
  if (!written.length) return { count: 0, text: "" };

  function section(field: keyof ReviewNote) {
    return written.map((note, index) => {
      const text = note[field].trim().replace(/\r\n?/g, "\n");
      return `${index + 1}. ${text || "____________________"}`;
    }).join("\n\n");
  }

  return {
    count: written.length,
    text: `Recall prompts\n\n${section("prompt")}\n\n\nMy corrections\n\n${section("correction")}\n`,
  };
}
