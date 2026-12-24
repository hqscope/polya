export const SESSION_MINUTES = [15, 30, 60] as const;
export type SessionMinutes = (typeof SESSION_MINUTES)[number];
export type PrepStep = "recall" | "practice" | "check";

// Both drafts are fixed. The previewed method, solo plan and course stay local.
export const PARTNER_QUESTION = {
  purpose: "How should we study?",
  question: { kind: "choice", options: ["Compare explanations", "Quiz each other"] },
} as const;

export const PARTNER_DRAFTS = {
  Perch: `Draft a Mesh choice: ${PARTNER_QUESTION.purpose} ${PARTNER_QUESTION.question.options.join(" or ")}`,
  Mesh: JSON.stringify(PARTNER_QUESTION),
};

// Budget the middle of the session for an independent attempt. A change of
// duration keeps completed steps and updates only the remaining estimate.
export function studySession(minutes: SessionMinutes, done: ReadonlySet<PrepStep>) {
  const bookend = minutes === 15 ? 3 : minutes / 6;
  const steps = [
    { id: "recall", minutes: bookend, text: "Pick one idea. Write what you remember without looking." },
    { id: "practice", minutes: minutes - bookend * 2, text: "Try a fresh example on your own. Mark where you get stuck." },
    { id: "check", minutes: bookend, text: "Check your reasoning against an allowed source. Note one thing to revisit." },
  ] as const;
  const remaining = steps.filter((step) => !done.has(step.id));
  return {
    steps,
    completed: steps.length - remaining.length,
    minutesLeft: remaining.reduce((sum, step) => sum + step.minutes, 0),
  };
}
