// Use the same vocabulary in the course picker, materials and conversation history.
// Preserve term numbers as strings so 5 matches 05, but not 15 or 50.
const ALIASES = new Map([
  ["hw", "homework"],
  ["pset", "problem set"],
  ["lec", "lecture"],
  ["mt", "midterm"],
  ["proj", "project"],
  ["wk", "week"],
]);

export function courseWords(text: string): string[] {
  const words = text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").match(/\p{L}+|\d+/gu) ?? [];
  return words.flatMap((word) => {
    const expanded = ALIASES.get(word);
    return expanded ? expanded.split(" ") : [word.replace(/^0+(?=\d)/, "")];
  });
}

export function courseMatches(query: string[], ...fields: (string | null | undefined)[]): boolean {
  if (query.length === 0) return true;
  const words = courseWords(fields.join(" "));
  return query.every((term) =>
    words.some((word) => /^\d/.test(term) ? word === term : word.startsWith(term)),
  );
}
