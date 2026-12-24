// A learner's own cue, reference note and attempt. No course or partner data.
type Card = {
  step: "write" | "recall" | "compare";
  question: string;
  note: string;
  answer: string;
};

type Action =
  | { type: "change"; field: "question" | "note" | "answer"; value: string }
  | { type: "hide" | "compare" | "edit" | "retry" | "clear" };

export const emptyCard: Card = { step: "write", question: "", note: "", answer: "" };

export function readyToRecall(card: Card) {
  return Boolean(card.question.trim() && card.note.trim());
}

export function updateCard(card: Card, action: Action): Card {
  switch (action.type) {
    case "change": {
      const editable = action.field === "answer" ? "recall" : "write";
      return card.step === editable ? { ...card, [action.field]: action.value } : card;
    }
    case "hide":
      return card.step === "write" && readyToRecall(card) ? { ...card, step: "recall" } : card;
    case "compare":
      return card.step === "recall" && card.answer.trim() ? { ...card, step: "compare" } : card;
    case "edit":
      return { ...card, step: "write" };
    case "retry":
      return card.step === "compare" ? { ...card, step: "recall", answer: "" } : card;
    case "clear":
      return emptyCard;
  }
}
