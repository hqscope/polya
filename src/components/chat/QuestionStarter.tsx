"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { IDEA_LIMIT, questionStarter, studyGoals, TOPIC_LIMIT, type StudyGoal } from "@/lib/question-starter";

const field = "mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface px-3 py-2 text-[14px] font-normal text-ink";

export default function QuestionStarter({ occupied, onCompose }: {
  occupied: boolean;
  onCompose: (text?: string) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const topicBox = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState<StudyGoal>("read");
  const [topic, setTopic] = useState("");
  const [thought, setThought] = useState("");
  const question = questionStarter(goal, topic, thought);
  const topicTooLong = topic.trim().length > TOPIC_LIMIT;
  const ideaTooLong = goal === "reason" && thought.trim().length > IDEA_LIMIT;

  useLayoutEffect(() => {
    if (!open) return;
    panel.current?.scrollIntoView({ block: "nearest" });
    topicBox.current?.focus();
  }, [open]);

  function close(text?: string) {
    setOpen(false);
    setTopic("");
    setThought("");
    setGoal("read");
    // The toggle disappears if the student typed a draft while this was open.
    if (text || occupied) onCompose(text);
    else toggle.current?.focus();
  }

  if (occupied && !open) return null;
  return (
    <div ref={panel} className="mt-2 w-full max-w-md" onKeyDown={(event) => {
      if (open && event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        close();
      }
    }}>
      <button type="button" ref={toggle} aria-expanded={open} aria-controls={id}
        className="inline-flex min-h-11 cursor-pointer items-center gap-1 px-2 text-[13px] font-semibold text-accent-ink hover:underline"
        onClick={() => open ? close() : setOpen(true)}>
        Help me word a question
        <ChevronDown aria-hidden size={15} className={open ? "rotate-180" : ""} />
      </button>
      <div id={id} hidden={!open}>
        <div className="card mt-3 flex flex-col gap-3 p-3 text-left text-[13px] sm:p-4">
          <label className="font-semibold">
            Topic or concept
            <input ref={topicBox} value={topic} autoComplete="off" className={field}
              placeholder="For example, probability" aria-invalid={topicTooLong}
              aria-describedby={topicTooLong ? id + "-topic-error" : undefined}
              onChange={(event) => setTopic(event.target.value)} />
          </label>
          {topicTooLong && (
            <p role="alert" className="text-danger" id={id + "-topic-error"}>
              Keep the topic to {TOPIC_LIMIT} characters.
            </p>
          )}
          <fieldset className="min-w-0">
            <legend className="font-semibold">What would help?</legend>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {studyGoals.map(({ id: option, label }) => (
                <label key={option}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2.5 font-medium has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent-ink">
                  <input type="radio" name={id} value={option} checked={option === goal} className="accent-accent"
                    onChange={() => setGoal(option)} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {goal === "reason" && (
            <label className="font-semibold">
              My idea so far
              <textarea value={thought} rows={3} autoComplete="off" className={field}
                aria-invalid={ideaTooLong} aria-describedby={ideaTooLong ? id + "-idea-error" : undefined}
                onChange={(event) => setThought(event.target.value)} />
            </label>
          )}
          {ideaTooLong && (
            <p role="alert" className="text-danger" id={id + "-idea-error"}>
              Keep your idea to {IDEA_LIMIT} characters.
            </p>
          )}
          {question && (
            <div className="rounded-lg bg-rail p-3">
              <p className="mb-1 font-semibold">Preview</p>
              <p className="leading-relaxed wrap-anywhere whitespace-pre-wrap">{question}</p>
            </div>
          )}
          <p className="text-[12.5px] leading-relaxed text-ink2" role="status">
            {occupied ? "Your question box already has a draft. Cancel to keep working on it."
              : "You can edit the question before sending it."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="button-primary min-h-11 cursor-pointer disabled:cursor-default disabled:opacity-50"
              disabled={!question || occupied} onClick={() => {
                if (question && !occupied) close(question);
              }}>
              Use question
            </button>
            <button type="button" className="min-h-11 cursor-pointer px-2 font-medium text-ink2 hover:underline"
              onClick={() => close()}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
