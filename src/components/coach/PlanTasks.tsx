"use client";

/** Plan tasks to tick off. */
export default function PlanTasks({ tasks, label, onToggle }: {
  tasks: { id: string; text: string; done: boolean }[];
  label: string;
  onToggle: (id: string, done: boolean) => void;
}) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col p-0">
      {tasks.map((task) => (
        <li key={task.id}>
          <label className="flex min-h-9 cursor-pointer pointer-coarse:min-h-11 pointer-coarse:py-3 items-start gap-2.5 py-1.5 text-[13.5px] leading-normal">
            <input type="checkbox" checked={task.done} onChange={(event) => onToggle(task.id, event.target.checked)}
              className="mt-[3px] size-4 shrink-0 accent-accent" />
            <span className={`min-w-0 wrap-anywhere ${task.done ? "text-ink3 line-through" : ""}`}>{task.text}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
