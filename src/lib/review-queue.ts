import { RETRY_AFTER_MS } from "../../supabase/functions/_shared/study-progress.ts";
import type { PracticeItem } from "./practice-set.ts";
import type { AttemptRow, MockRow, QuestionRow, TopicRow } from "./study.ts";

export type ReviewGroup = "due" | "later" | "corrected";

export interface ReviewEntry {
  item: PracticeItem;
  topicKey: string;
  topicTitle: string;
  missedScore: number;
  latestScore: number;
  lastAttemptAt: number;
}

export type ReviewQueue = Record<ReviewGroup, ReviewEntry[]>;

/** Questions held for an unfinished mock exam. Not known while one is still being written. */
export function reservedQuestions(mocks: readonly Pick<MockRow, "status" | "question_ids">[]) {
  const open = mocks.filter((mock) => mock.status !== "submitted");
  return {
    ids: new Set(open.flatMap((mock) => mock.question_ids)),
    known: open.every((mock) => mock.status !== "building" && mock.question_ids.length > 0),
  };
}

// Coach notes are resolved by topic. A question leaves this queue only when
// the student gets that exact question right. Keep it separate from the notes.
export function reviewQueue(input: {
  topics: readonly Pick<TopicRow, "id" | "title">[];
  questions: readonly QuestionRow[];
  attempts: readonly AttemptRow[];
  reservedIds: ReadonlySet<string>;
  now: number;
}): ReviewQueue {
  const { topics, questions, attempts, reservedIds, now } = input;
  const queue: ReviewQueue = { due: [], later: [], corrected: [] };
  const names = new Map(topics.map((t) => [t.id, t.title]));
  const seen = new Set(reservedIds);
  const latest = new Map<string, AttemptRow>();
  const misses = new Map<string, AttemptRow>();
  for (const attempt of [...attempts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    const id = attempt.question_id;
    if (!latest.has(id)) latest.set(id, attempt);
    if (!attempt.all_correct && !misses.has(id)) misses.set(id, attempt);
  }

  for (const q of questions) {
    if (seen.has(q.id) || q.status !== "active" || (q.origin ?? "bank") !== "bank" || !q.parts.length) continue;
    const title = names.get(q.topic_id);
    const miss = misses.get(q.id);
    const last = latest.get(q.id);
    if (!title || !miss || !last) continue;
    const lastAttemptAt = Date.parse(last.created_at);
    if (!Number.isFinite(lastAttemptAt)) continue;
    seen.add(q.id);
    const group = last.all_correct ? "corrected" : now - lastAttemptAt >= RETRY_AFTER_MS ? "due" : "later";
    queue[group].push({
      // No old responses, sources, keys or worked solutions enter a new attempt.
      item: { id: q.id, topic_id: q.topic_id, stem: q.stem, parts: q.parts, hide_topic: q.hide_topic, retry: true },
      topicKey: q.hide_topic ? "mixed" : q.topic_id,
      topicTitle: q.hide_topic ? "Mixed practice" : title,
      missedScore: miss.score,
      latestScore: last.score,
      lastAttemptAt,
    });
  }
  queue.due.sort((a, b) => a.lastAttemptAt - b.lastAttemptAt);
  queue.later.sort((a, b) => a.lastAttemptAt - b.lastAttemptAt);
  queue.corrected.sort((a, b) => b.lastAttemptAt - a.lastAttemptAt);
  return queue;
}

/** Start with the oldest miss. Pick a different topic next when possible. */
export function shortReview(due: readonly ReviewEntry[]): ReviewEntry[] {
  const first: ReviewEntry[] = [];
  const rest: ReviewEntry[] = [];
  const seen = new Set<string>();
  for (const row of due) {
    (seen.has(row.topicKey) ? rest : first).push(row);
    seen.add(row.topicKey);
    if (first.length === 3) break;
  }
  return [...first, ...rest].slice(0, 3);
}

export function reviewWait(lastAttemptAt: number, now: number): string {
  const minutes = Math.ceil((lastAttemptAt + RETRY_AFTER_MS - now) / 60_000);
  if (minutes <= 0) return "Due now";
  return minutes < 60 ? `In ${minutes} min` : `In ${Math.ceil(minutes / 60)} hr`;
}

export function reviewScore(score: number): string {
  const percent = Math.round(score * 100);
  if (score > 0 && percent === 0) return "<1%";
  if (score < 1 && percent === 100) return ">99%";
  return `${percent}%`;
}
