import { findInChat } from "./chat-find.ts";

// A snippet may be a preview of a previous version of the passage. Only
// mark an exact, unambiguous excerpt, without rewriting the source text.
export function citationExcerpt(text: string, snippet: string) {
  const quote = snippet.trim();
  if (!quote) return null;
  const start = text.indexOf(quote);
  if (start < 0 || text.indexOf(quote, start + 1) >= 0) return null;
  return { start, end: start + quote.length };
}

export function passageFocus(text: string, snippet: string, query: string, index: number) {
  const excerpt = citationExcerpt(text, snippet);
  // Reuse the chat's literal math and whitespace matching on this unit only.
  const matches = findInChat([text], query);
  const match = matches[index];
  return {
    excerpt,
    highlight: query.trim() ? match ?? null : excerpt,
    count: matches.length,
  };
}
