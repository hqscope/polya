import type { SavedAnswer } from "./saved-answers.ts";

export const ROUND_SIZE = 5;

// Only use visible, already-authorized text replies. Vary the conversation
// titles in the first round without dropping later replies in the same thread.
export function recallDeck(matches: readonly string[], answers: ReadonlyMap<string, SavedAnswer>) {
  const threads = new Set<string>();
  const first: string[] = [];
  const rest: string[] = [];
  for (const id of new Set(matches)) {
    const answer = answers.get(id);
    if (!answer?.content.trim()) continue;
    (threads.has(answer.thread) ? rest : first).push(id);
    threads.add(answer.thread);
  }
  return [...first, ...rest];
}

export function recallRound(ids: string[], remaining = ids.slice(ROUND_SIZE)) {
  const missed: string[] = [];
  return { cards: ids.slice(0, ROUND_SIZE), remaining, index: 0, revealed: false, missed };
}

export type RecallRound = ReturnType<typeof recallRound>;
export type RecallAction = "reveal" | "again" | "got-it" | "repeat" | "next";

export function advanceRecall(round: RecallRound, action: RecallAction): RecallRound {
  const { cards, index, missed, remaining } = round;
  if (index === cards.length) {
    if (action === "repeat" && missed.length) return recallRound(missed, remaining);
    if (action === "next" && remaining.length) return recallRound(remaining);
    return round;
  }
  if (action === "reveal") return { ...round, revealed: true };
  if (!round.revealed || (action !== "again" && action !== "got-it")) return round;
  return {
    ...round, index: index + 1, revealed: false,
    missed: action === "again" ? [...missed, cards[index]] : missed,
  };
}
