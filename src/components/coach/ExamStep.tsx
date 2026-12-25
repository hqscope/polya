import Link from "next/link";

import NextStepCard from "@/components/study/NextStepCard";
import type { NextStep } from "@/lib/next-step";

/** An exam's next step with its buttons, above the conversation or at the end of practice. */
export default function ExamStep({ step, courseId, examId, busy, suggesting, afterPractice, onStart, onMarkDone }: {
  step: NextStep;
  courseId: string;
  examId: string;
  /** The coach is answering, so it can't take another request yet. */
  busy: boolean;
  suggesting: boolean;
  afterPractice?: boolean;
  onStart: (step: NextStep) => void;
  onMarkDone: (taskId: string) => void;
}) {
  return (
    <NextStepCard title={step.title} reason={step.reason} note={afterPractice ? "Next" : undefined}
      className={afterPractice ? "card p-4" : "shrink-0 border-b border-line-soft bg-rail px-4 py-3 sm:px-7"}>
      {step.kind === "plan" ? (
        <button type="button" onClick={() => onMarkDone(step.task.id)} className="min-h-9 cursor-pointer px-2.5 text-[12.5px] font-semibold text-ink2 hover:text-ink">
          Mark done
        </button>
      ) : null}
      {step.kind === "mock" || step.kind === "materials" ? (
        <Link href={step.kind === "mock" ? `/app/courses/${courseId}/study/${examId}/mock/${step.mockId}` : `/app/courses/${courseId}/materials`}
          className="button-primary">{step.action}</Link>
      ) : (
        <button type="button" onClick={() => onStart(step)}
          disabled={step.kind === "topics" ? suggesting : busy && (step.kind === "plan" || step.kind === "new_mock")}
          className="button-primary cursor-pointer disabled:opacity-50">
          {step.kind === "topics" && suggesting ? "Reading your course…" : step.action}
        </button>
      )}
    </NextStepCard>
  );
}
