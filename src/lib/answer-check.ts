/** What the student sends to have a reply checked and explained again. */
export function againPrompt(reply: string, latest: boolean): string {
  const ask = "Can you check that against my course and explain it a different way?";
  if (latest) return ask;
  const words = reply.replace(/\[\d+(?:,\s*\d+)*\]/g, "").replace(/\s+/g, " ").trim();
  const start = words.length > 120 ? `${words.slice(0, 120).replace(/\s\S*$/, "")}…` : words;
  return start ? `${ask} I mean your earlier reply that starts “${start}”` : ask;
}
