"use client";

import { useState, type ReactNode } from "react";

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

function Tasks({ tasks, onToggle }: {
  tasks: { id: string; text: string; done: boolean }[];
  onToggle: (id: string, done: boolean) => void;
}) {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {tasks.map((task) => (
        <li key={task.id}>
          <label className="flex min-h-10 cursor-pointer items-start gap-2.5 py-2 text-[13.5px] leading-normal">
            <input type="checkbox" checked={task.done} onChange={(event) => onToggle(task.id, event.target.checked)}
              className="mt-[3px] size-4 shrink-0 accent-accent" />
            <span className={`min-w-0 wrap-anywhere ${task.done ? "text-ink3 line-through" : ""}`}>{task.text}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** What's waiting when a student comes back to an exam. Gone once they start something. */
export default function ExamReturnCard({ back, due, first, onToggle, onAsk, onReview }: {
  back: ExamReturn;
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

  return (
    <section aria-labelledby="exam-return" className="card overflow-hidden">
      <h3 id="exam-return" className="px-4 py-3 text-[16px] wrap-anywhere">{back.heading}</h3>
      {back.today.length > 0 ? (
        <div className="border-t border-line-soft px-4 pt-3 pb-1.5">
          <h4 className="m-0 text-[12px] font-semibold text-ink2">Today’s plan</h4>
          <Tasks tasks={back.today} onToggle={onToggle} />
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
          <Tasks tasks={late.slice(0, LATE_SHOWN).map((task) => ({ ...task, done: !undone.has(task.id) }))} onToggle={onToggle} />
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
