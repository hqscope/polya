// While the clock is running the checklist knows only completion and flags.
// It never needs the student's answers, question content or any key in the UI.
import { isAnswered, isBlank, type MockDraft, type MockQuestion } from "./mock-exam.ts";

/** Visit blank and partly answered questions, wrapping once without revisiting the current one. */
export function nextUnfinished(questions: readonly MockQuestion[], draft: MockDraft): number | null {
  for (let step = 1; step < questions.length; step++) {
    const index = (draft.current + step) % questions.length;
    if (!isAnswered(questions[index], draft)) return index;
  }
  return null;
}

export function mockChecklist(questions: readonly MockQuestion[], draft: MockDraft) {
  return questions.flatMap((q, index) => {
    const flagged = draft.flagged.includes(q.id);
    const answered = isAnswered(q, draft);
    if (!flagged && answered) return [];
    const status = answered ? "Answered" : isBlank(q, draft) ? "Blank" : "Unfinished";
    return [{ index, flagged, status }];
  });
}
