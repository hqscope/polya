// Short practice sets use the questions the exam already has. Keep a small
// snapshot when the student starts so grading can't reorder the next question.
import {
  dueReviews,
  progressByTopic,
  weakestFirst,
  type ProgressAttempt,
  type StageTopic,
} from "../../supabase/functions/_shared/study-progress.ts";
import type { ReviewQuestion } from "./mock-exam.ts";
import { PRACTICE_MINUTES, type PracticeMinutes } from "./practice-clock.ts";
import type { PublicPart, QuestionRow } from "./study.ts";

export type PracticeItem = Pick<QuestionRow, "id" | "stem" | "parts" | "topic_id" | "hide_topic"> & {
  retry: boolean;
};

// Copy only the prompt. In particular, a submitted mock's original responses,
// grading and worked solution have no place in a fresh practice attempt.
function promptFor(question: Pick<PracticeItem, "id" | "stem" | "parts" | "topic_id">, retry: boolean): PracticeItem {
  const { id, stem, parts, topic_id } = question;
  return { id, stem, parts, topic_id, retry };
}

/** A rough planning allowance, never a deadline. Include a minute to read the stem. */
function estimatedMinutes(parts: readonly PublicPart[]): number {
  return parts.reduce((total, part) => total + (part.kind === "free_response" ? 5 : part.kind === "mc" ? 1 : 2), 1);
}

interface PracticePlan {
  items: PracticeItem[];
  minutes: number;
  // Smallest selectable time that fits at least one eligible question.
  reviewBudget?: PracticeMinutes;
  newBudget?: PracticeMinutes;
}

export function quickPractice(input: {
  topics: readonly StageTopic[];
  questions: readonly QuestionRow[];
  attempts: readonly ProgressAttempt[];
  reservedIds: ReadonlySet<string>;
  now: number;
  minutes: number;
  reviewOnly?: boolean;
}): PracticePlan {
  const { topics, questions, attempts, reservedIds, now, minutes } = input;
  const items: PracticeItem[] = [];
  if (!Number.isFinite(minutes) || minutes <= 0) return { items, minutes: 0 };

  const attempted = new Set(attempts.map((a) => a.question_id));
  const due = dueReviews({ topics, attempts, now, limit: Math.max(topics.length, attempts.length) });
  const retryOrder = new Map(due.questionIds.map((id, i) => [id, i]));
  const weak = weakestFirst(topics, progressByTopic(topics, attempts));
  const order = [...new Set([...due.topicIds, ...weak.map((topic) => topic.id)])];
  const byTopic = new Map<string, QuestionRow[]>(order.map((id) => [id, []]));
  const seen = new Set(reservedIds);
  for (const q of questions) {
    if (seen.has(q.id) || q.status !== "active" || (q.origin ?? "bank") !== "bank" || !q.parts.length) continue;
    if (attempted.has(q.id) && !retryOrder.has(q.id)) continue;
    seen.add(q.id);
    byTopic.get(q.topic_id)?.push(q);
  }

  // Per topic, oldest due misses come first. Alternate topics within
  // each pass so a student with one weak topic can still get mixed practice.
  const candidates = [...byTopic.values()].flatMap((group) =>
    group
      .sort((a, b) =>
        (retryOrder.get(a.id) ?? retryOrder.size) - (retryOrder.get(b.id) ?? retryOrder.size) ||
        Date.parse(a.created_at) - Date.parse(b.created_at),
      )
      .map((q, round) => ({ q, round, retry: retryOrder.has(q.id) })),
  );
  candidates.sort((a, b) => Number(b.retry) - Number(a.retry) || a.round - b.round);

  let used = 0;
  let shortestReview = Infinity;
  let shortestNew = Infinity;
  for (const { q, retry } of candidates) {
    const cost = estimatedMinutes(q.parts);
    // Use the same screened questions for the time suggestion as for the set.
    // A reserved mock or a miss that's still cooling down can't affect either.
    if (retry) shortestReview = Math.min(shortestReview, cost);
    else {
      shortestNew = Math.min(shortestNew, cost);
      if (input.reviewOnly) continue;
    }
    if (used + cost > minutes) continue;
    items.push({ ...promptFor(q, retry), hide_topic: q.hide_topic });
    used += cost;
  }
  return {
    items,
    minutes: used,
    reviewBudget: PRACTICE_MINUTES.find((budget) => budget >= shortestReview),
    newBudget: PRACTICE_MINUTES.find((budget) => budget >= shortestNew),
  };
}

/** Explicit retries are available only from an already graded mock report. */
export function mockPractice(
  questions: readonly (ReviewQuestion & { status?: string })[],
  reported: ReadonlySet<string>,
): PracticeItem[] {
  return questions
    .filter((question) =>
      question.attempt?.all_correct === false &&
      question.attempt.question_id === question.id &&
      question.key?.question_id === question.id &&
      (question.status ?? "active") === "active" &&
      !reported.has(question.id),
    )
    .map((question) => promptFor(question, true));
}
