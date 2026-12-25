// Edits to the topic list that apply to whatever the list is by the time the
// save finishes, so two quick edits don't undo each other on screen.
//
// Pure so `tests/` can import it under Node's test runner.
import type { TopicRow } from "./study.ts";

export type TopicEdit = (topics: TopicRow[]) => TopicRow[];

export const renameTopic = (id: string, title: string): TopicEdit => (topics) =>
  topics.map((t) => (t.id === id ? { ...t, title } : t));

export const removeTopic = (id: string): TopicEdit => (topics) => topics.filter((t) => t.id !== id);

export const addTopic = (topic: TopicRow): TopicEdit => (topics) => [...topics, topic];

/**
 * The positions to save when a topic moves up or down one place, or null when
 * it can't. Numbers the whole list, so topics that ended up sharing a position
 * come apart again; only the ones that change are included.
 */
export function movedPositions(topics: readonly TopicRow[], id: string, delta: -1 | 1): Record<string, number> | null {
  const from = topics.findIndex((t) => t.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= topics.length) return null;
  const order = [...topics];
  [order[from], order[to]] = [order[to]!, order[from]!];
  return Object.fromEntries(order.flatMap((t, position) => (t.position === position ? [] : [[t.id, position]])));
}

/** Gives topics the positions they were saved with and puts the list in that order. */
export const placeTopics = (positions: Readonly<Record<string, number>>): TopicEdit => (topics) =>
  topics
    .map((t) => (t.id in positions ? { ...t, position: positions[t.id]! } : t))
    .sort((a, b) => a.position - b.position);
