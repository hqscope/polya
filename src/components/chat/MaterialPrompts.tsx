"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";

import { materialPrompt } from "@/lib/material-prompt";
import { TUTOR_MESSAGE_MAX_CHARS } from "../../../supabase/functions/_shared/tutor-limits.ts";

const prompts = [
  ["Find the main idea", "Help me identify the main idea. What detail supports it?"],
  ["Work through an example", "Guide me through one example from this reading. Pause so I can try the next step."],
  ["Quiz me", "Ask me one question about this reading. Wait for my attempt before giving feedback."],
] as const;

export default function MaterialPrompts({ draft, pristine, onCompose }: {
  draft: string;
  pristine: boolean;
  onCompose: (text?: string) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string>();
  // Keep the choice, never a snapshot of the student's text. They can continue
  // editing the question box while deciding whether to add this prompt.
  const preview = selected && materialPrompt(draft, selected, pristine);
  const showChoices = !!preview || (!!draft && !pristine);

  useLayoutEffect(() => {
    if (!selected) return;
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function close(text?: string) {
    setSelected(undefined);
    onCompose(text);
  }

  return (
    <div className="mt-4 w-full max-w-md" onKeyDown={(event) => {
      if (selected && event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        close();
      }
    }}>
      <div className="flex flex-wrap justify-center gap-2">
        {prompts.map(([label, prompt]) => (
          <button type="button" key={label}
            className="button-secondary min-h-11 cursor-pointer rounded-lg px-3 py-1 text-[12.5px] aria-expanded:border-accent aria-expanded:bg-accent-soft aria-expanded:text-accent-ink"
            aria-expanded={showChoices ? selected === prompt : undefined} aria-controls={showChoices ? id : undefined}
            onClick={() => {
              if (selected === prompt) return close();
              const next = materialPrompt(draft, prompt, pristine);
              if (next.action === "use") close(next.text);
              else setSelected(prompt);
            }}>{label}</button>
        ))}
      </div>
      <div id={id} hidden={!preview}>
        {preview && (
          <div ref={panel} role="group" aria-label="Prompt preview" aria-describedby={id + "-prompt " + id + "-status"} tabIndex={-1}
            className="card mt-3 space-y-3 p-3 text-left text-[13px] sm:p-4">
            <p className="font-semibold">Prompt preview</p>
            <p id={id + "-prompt"} className="leading-relaxed">{selected}</p>
            <p role="status" id={id + "-status"} className="text-[12.5px] leading-relaxed text-ink2">
              {preview.action === "duplicate" ? "This prompt is already in your draft."
                : preview.action === "too_long" ? `Shorten your draft to fit the ${TUTOR_MESSAGE_MAX_CHARS.toLocaleString("en-US")}-character limit.`
                : preview.action === "append" ? "This adds a new paragraph after your text."
                : "You can edit the question before sending it."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="button-primary min-h-11 cursor-pointer disabled:cursor-default disabled:opacity-50"
                disabled={!preview.text} onClick={() => { if (preview.text) close(preview.text); }}>
                {preview.action === "use" ? "Use question" : "Add to draft"}
              </button>
              <button type="button" className="min-h-11 cursor-pointer px-2 font-medium text-ink2 hover:underline"
                onClick={() => close()}>Keep writing</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
