export const studyGoals = [
  { id: "read", label: "Find a reading" },
  { id: "quiz", label: "Quiz me" },
  { id: "reason", label: "Check my idea" },
] as const;

export type StudyGoal = typeof studyGoals[number]["id"];

export const TOPIC_LIMIT = 140;
export const IDEA_LIMIT = 600;

// Keep the preview identical to what goes into the editable question box.
// A thought entered for one goal never follows the student to a different one.
export function questionStarter(goal: StudyGoal, topic: string, thought: string): string | null {
  const subject = topic.trim();
  if (!subject || subject.length > TOPIC_LIMIT || /[\r\n]/.test(subject)) return null;
  switch (goal) {
    case "read":
      return `Where do my course materials introduce “${subject}”? Point me to a passage and give me one thing to look for as I read.`;
    case "quiz":
      return `Ask me one question about “${subject}” from my course materials. Wait for my attempt before giving feedback.`;
    case "reason": {
      const idea = thought.trim();
      if (!idea || idea.length > IDEA_LIMIT) return null;
      return `I’m working on “${subject}”. Here’s what I think so far.\n\n${idea}\n\nWhich assumption should I check first? Ask me one question to help me test it.`;
    }
  }
}
