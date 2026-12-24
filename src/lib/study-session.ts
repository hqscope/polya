export const SESSION_MINUTES = [15, 30, 60] as const;
export type SessionMinutes = (typeof SESSION_MINUTES)[number];
export type PrepStep = "recall" | "practice" | "check";

export const STUDY_WINDOWS = ["9 am to 5 pm", "5 pm to 9 pm"] as const;
export type StudyWindow = (typeof STUDY_WINDOWS)[number];

// Use the whole session budget. Remaining step estimates can be shorter
// than the 15-minute minimum for a Perch focus block.
export function studyTimeRequest(minutes: SessionMinutes, hours: StudyWindow) {
  return `Find up to three ${minutes}-minute study blocks in the next seven days, one per day from ${hours}. ` +
    "Check only Google Calendar free/busy times. Don’t book anything.";
}

// Both drafts are fixed. The previewed method, solo plan and course stay local.
export const PARTNER_QUESTION = {
  purpose: "How should we study?",
  question: { kind: "choice", options: ["Compare explanations", "Quiz each other"] },
} as const;

export const PARTNER_DRAFTS = {
  Perch: `Draft a Mesh choice: ${PARTNER_QUESTION.purpose} ${PARTNER_QUESTION.question.options.join(" or ")}`,
  Mesh: JSON.stringify(PARTNER_QUESTION),
};

export const PARTNER_DRAFT_FILE = {
  name: "mesh-draft.json",
  href: "data:application/json;charset=utf-8," + encodeURIComponent(PARTNER_DRAFTS.Mesh),
} as const;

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
