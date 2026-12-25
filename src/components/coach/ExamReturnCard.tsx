"use client";

import { useState, type ReactNode } from "react";

import PlanTasks from "@/components/coach/PlanTasks";
import { refitRequest, type ExamReturn } from "@/lib/exam-return";

const LATE_SHOWN = 4;

function Row({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line-soft px-4 py-3">
      <p className="m-0 min-w-0 flex-1 basis-44 text-[13px] text-ink2">{children}</p>
      {action}
    </div>
  );
}

/** What's waiting when a student comes back to an exam. Gone once they start something. */
export default function ExamReturnCard({ back, planBeside, due, first, onToggle, onAsk, onReview }: {
  back: ExamReturn;
  /** The plan is already on screen next to this card. */
  planBeside: boolean;
  /** Missed questions ready to retry. */
  due: number;
  /** How many of them one set starts with. */
  first: number;
  onToggle: (id: string, done: boolean) => void;
  onAsk: (message: string) => void;
  onReview: () => void;
}) {
  // A task ticked here stays in view, crossed out.
  const [late] = useState(back.late);
  const undone = new Set(back.late.map((task) => task.id));
  const button = "button-secondary min-h-10 shrink-0 cursor-pointer text-[13px]";

  if (planBeside && back.hasPlan && late.length === 0 && due === 0) return null;
  return (
    <section aria-labelledby="exam-return" className="card overflow-hidden">
      <h3 id="exam-return" className="px-4 py-3 text-[16px] wrap-anywhere">{back.heading}</h3>
      {planBeside && back.hasPlan ? null : back.today.length > 0 ? (
        <div className="border-t border-line-soft px-4 pt-3 pb-1.5">
          <h4 className="m-0 text-[12px] font-semibold text-ink2">Today’s plan</h4>
          <PlanTasks label="Today’s plan" tasks={back.today} onToggle={onToggle} />
        </div>
      ) : back.hasPlan ? (
        <Row>Nothing planned for today.</Row>
      ) : (
        <Row action={
          <button type="button" className={button} onClick={() => onAsk("Make me a plan for the days I have left.")}>Make a plan</button>
        }>You don’t have a study plan for this exam yet.</Row>
      )}
      {late.length > 0 ? (
        <div className="border-t border-line-soft px-4 pt-3 pb-3">
          <h4 className="m-0 text-[12px] font-semibold text-amber">Left from earlier days</h4>
          <PlanTasks label="Left from earlier days" tasks={late.slice(0, LATE_SHOWN).map((task) => ({ ...task, done: !undone.has(task.id) }))} onToggle={onToggle} />
          {late.length > LATE_SHOWN ? <p className="m-0 pb-2 text-[12.5px] text-ink2">And {late.length - LATE_SHOWN} more.</p> : null}
          {back.canRefit ? (
            <button type="button" className={button} onClick={() => onAsk(refitRequest(back.late))}>Fit into the days left</button>
          ) : null}
        </div>
      ) : null}
      {due > 0 ? (
        <Row action={<button type="button" className={button} onClick={onReview}>{first < due ? `Start with ${first}` : "Start"}</button>}>
          {due === 1 ? "1 missed question is" : `${due} missed questions are`} ready to try again.
        </Row>
      ) : null}
    </section>
  );
}
