import { TUTOR_MESSAGE_MAX_CHARS } from "../../supabase/functions/_shared/tutor-limits.ts";

// Only the page's untouched reading question can be swapped in one click.
// For an edit or a restored draft, preview the exact addition before applying it.
export function materialPrompt(draft: string, prompt: string, pristine: boolean) {
  if (!draft || pristine) return { action: "use", text: prompt } as const;
  return appendParagraph(draft, prompt);
}

export function appendParagraph(draft: string, prompt: string) {
  if (draft.includes(prompt)) return { action: "duplicate" } as const;
  const gap = draft.endsWith("\n\n") ? "" : draft.endsWith("\n") ? "\n" : "\n\n";
  const text = draft + gap + prompt;
  if (text.length > TUTOR_MESSAGE_MAX_CHARS) return { action: "too_long" } as const;
  return { action: "append", text } as const;
}
