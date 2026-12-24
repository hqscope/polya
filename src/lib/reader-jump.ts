import type { Passage } from "./materials.ts";

export type JumpKind = "Page" | "Time" | "Passage";

export function jumpKinds(passages: readonly Passage[]): JumpKind[] {
  const kinds = new Set<JumpKind>();
  for (const { range } of passages) if (range) kinds.add(range.kind);
  return [...kinds, "Passage"];
}

function seconds(text: string) {
  if (!/^\d{1,8}(:[0-5]\d){1,2}$/.test(text)) return null;
  return text.split(":").reduce((total, part) => 60 * total + Number(part), 0);
}

// Always resolve against the current readable passages. A missing page or gap
// in the transcript is not permission to guess a nearby destination.
export function jumpDestination(passages: readonly Passage[], kind: JumpKind, input: string) {
  const text = input.trim();
  const value = kind === "Time" ? seconds(text) : Number(text);
  if (value === null) return { error: "Use minutes and seconds, like 12:30, or hours, like 1:12:30." };
  if (kind !== "Time" && (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < 1)) {
    return { error: kind === "Page" ? "Enter a page number of 1 or more." : "Enter a passage number of 1 or more." };
  }
  if (kind === "Passage") {
    const passage = passages.find((item) => item.ordinal + 1 === value);
    return passage ? { passage } : { error: "That passage isn’t available in this file." };
  }
  let passage: Passage | undefined;
  for (const item of passages) {
    const { range } = item;
    if (range?.kind !== kind) continue;
    // At shared boundaries prefer a new segment starting here. Keep the
    // earliest passage for repeated chunks from the same page or second.
    if (range.start === value) return { passage: item };
    if (!passage && range.start < value && range.end !== null && value <= range.end) passage = item;
  }
  if (passage) return { passage };
  return { error: kind === "Time" ? "No transcript passage covers that time." : "That page isn’t available in this file." };
}
