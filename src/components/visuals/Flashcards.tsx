"use client";

import { useState, type KeyboardEvent } from "react";

import RichText from "@/components/chat/RichText";
import type { VisualCallbacks } from "@/components/visuals/Visual";
import type { FlashcardsSpec } from "../../../supabase/functions/_shared/visuals.ts";

export default function Flashcards({ spec, callbacks }: { spec: FlashcardsSpec; callbacks: VisualCallbacks }) {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const card = spec.cards[index];
  if (!card) return null;

  const go = (next: number) => {
    callbacks.onInteract();
    setIndex((next + spec.cards.length) % spec.cards.length);
    setFlipped(false);
  };
  const flip = () => {
    callbacks.onInteract();
    setFlipped((f) => !f);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight") go(index + 1);
    else if (event.key === "ArrowLeft") go(index - 1);
  };

  return (
    <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
      <div
        className={`flex min-h-[120px] flex-col items-center justify-center rounded-lg border px-4 py-5 text-center transition-colors ${
          flipped ? "border-accent bg-accent-soft" : "border-line bg-rail"
        }`}
      >
        <span className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink3">
          Card {index + 1}, {flipped ? "back" : "front"}
        </span>
        <div aria-live="polite" className="text-[14px] leading-relaxed text-ink">
          <RichText text={flipped ? card.back : card.front} onCite={callbacks.onCite} activeCitation={callbacks.activeCitation} />
        </div>
      </div>
      <div className="flex items-center justify-between text-[12.5px] text-ink2">
        <button type="button" onClick={() => go(index - 1)} className="rounded-md border border-line px-2.5 py-1 hover:bg-line-soft">
          Previous
        </button>
        <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={flip}
            className="rounded-md bg-btn px-3 py-1 font-medium text-btn-text hover:bg-btn-hover"
          >
            {flipped ? "Show front" : "Flip card"}
          </button>
          <span>
            {index + 1} / {spec.cards.length}
          </span>
        </span>
        <button type="button" onClick={() => go(index + 1)} className="rounded-md border border-line px-2.5 py-1 hover:bg-line-soft">
          Next
        </button>
      </div>
    </div>
  );
}
