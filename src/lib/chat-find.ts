import { passageSearch } from "./materials.ts";

export interface ChatMatch {
  message: number;
  start: number;
  end: number;
}

// Offsets stay in UTF-16, just like browser text ranges. Keep each question
// and reply separate, even when a phrase straddles the two messages.
export function findInChat(messages: readonly string[], query: string): ChatMatch[] {
  const pattern = passageSearch(query);
  if (!pattern) return [];
  const all = new RegExp(pattern.source, pattern.flags + "g");
  const matches: ChatMatch[] = [];
  messages.forEach((text, message) => {
    for (const match of text.matchAll(all)) {
      matches.push({ message, start: match.index, end: match.index + match[0].length });
    }
  });
  return matches;
}

export function stepMatch(current: number, length: number, direction: 1 | -1): number {
  return length ? (current + length + direction) % length : 0;
}
