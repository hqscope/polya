import { attemptTopics } from "../../supabase/functions/_shared/study-progress.ts";
import type { ReviewQuestion } from "./mock-exam.ts";
import { mockPractice } from "./practice-set.ts";

export type ReviewFilter = "all" | "missed" | "flagged";

export function hasResult(question: ReviewQuestion) {
  return question.attempt?.question_id === question.id && question.key?.question_id === question.id;
}

// Keep the submitted numbers and original grades even when a question
// belongs to multiple topics or is answered correctly on a later retry.
export function mockReviewSelection(input: {
  questions: readonly ReviewQuestion[];
  topic: string | null;
  filter: ReviewFilter;
  flags: ReadonlySet<string>;
  reported: ReadonlySet<string>;
  retries: ReadonlyMap<string, boolean>;
}) {
  const { questions, topic, filter, flags, reported, retries } = input;
  const topics = new Set<string>();
  const all = questions.map((question, index) => {
    const ids = attemptTopics(question);
    for (const id of ids) topics.add(id);
    const missed = question.attempt?.question_id === question.id && question.attempt.all_correct === false;
    return { question, number: index + 1, ids, missed, flagged: flags.has(question.id) };
  });
  const scoped = topic === null ? all : all.filter((entry) => entry.ids.includes(topic));
  const counts = {
    all: scoped.length,
    missed: scoped.filter((entry) => entry.missed).length,
    flagged: scoped.filter((entry) => entry.flagged).length,
  };
  const shown = filter === "all" ? scoped : scoped.filter((entry) => entry[filter]);
  // Reuse the eligibility and prompt-only projection for full-set retries.
  // Flags are only bookmarks. They never unlock a retry on their own.
  const eligible = mockPractice(questions, reported);
  const visible = new Set(shown.map((entry) => entry.question.id));
  const practice = eligible.filter((item) => visible.has(item.id));
  const remaining = practice.filter((item) => !retries.get(item.id));
  const tried = practice.filter((item) => retries.has(item.id)).length;
  return { topics, counts, shown, eligible, remaining, tried, corrected: practice.length - remaining.length };
}
