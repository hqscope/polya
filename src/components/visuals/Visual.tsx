"use client";

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import CitationPill from "@/components/chat/CitationPill";
import MathText from "@/components/MathText";
import DistributionExplorer from "@/components/visuals/DistributionExplorer";
import Flashcards from "@/components/visuals/Flashcards";
import FunctionPlot from "@/components/visuals/FunctionPlot";
import HtmlVisual from "@/components/visuals/HtmlVisual";
import LabeledDiagram from "@/components/visuals/LabeledDiagram";
import Quiz from "@/components/visuals/Quiz";
import StepReveal from "@/components/visuals/StepReveal";
import { logVisualEvent, type VisualRef } from "@/lib/visual-events";
import { visualTextEquivalent, type VisualSpec } from "../../../supabase/functions/_shared/visuals.ts";

export interface VisualCallbacks {
  /** Call on the student's first real interaction (a slider, a flip, a reveal). */
  onInteract: () => void;
  onQuizAnswer: (itemIndex: number, correct: boolean) => void;
  onCite?: (n: number) => void;
  activeCitation?: number | null;
}

interface Props {
  spec: VisualSpec;
  /** Where this visual lives, for usage records; null while the reply is still arriving. */
  logRef: Omit<VisualRef, "kind"> | null;
  onCite?: (n: number) => void;
  activeCitation?: number | null;
}

export default function Visual({ spec, logRef, onCite, activeCitation }: Props) {
  const surface = logRef?.surface ?? null;
  const conversationId = logRef?.conversationId ?? null;
  const messageId = logRef?.messageId ?? null;
  const index = logRef?.index ?? null;
  const kind = spec.kind;
  const ref = useMemo<VisualRef | null>(
    () => (surface !== null && index !== null ? { surface, conversationId, messageId, index, kind } : null),
    [surface, conversationId, messageId, index, kind],
  );
  const interacted = useRef(false);
  const [thumbs, setThumbs] = useState<1 | -1 | null>(null);

  useEffect(() => {
    if (ref) logVisualEvent(ref, { event: "shown" });
  }, [ref]);

  const onInteract = useCallback(() => {
    if (interacted.current || !ref) return;
    interacted.current = true;
    logVisualEvent(ref, { event: "interacted" });
  }, [ref]);
  const onQuizAnswer = useCallback(
    (itemIndex: number, correct: boolean) => {
      if (ref) logVisualEvent(ref, { event: "quiz_answered", itemIndex, correct });
    },
    [ref],
  );
  const rate = (value: 1 | -1) => {
    setThumbs(value);
    if (ref) logVisualEvent(ref, { event: "feedback", thumbs: value });
  };

  const callbacks: VisualCallbacks = { onInteract, onQuizAnswer, onCite, activeCitation };
  const textVersion = visualTextEquivalent(spec);

  return (
    <figure className="my-3 rounded-lg border border-line bg-surface px-3.5 py-3" aria-label={spec.title}>
      <figcaption className="mb-2">
        <span className="text-[13.5px] font-semibold text-ink"><MathText text={spec.title} /></span>
        {spec.cite.map((n) => (
          <CitationPill key={n} n={n} active={activeCitation === n} onClick={onCite} />
        ))}
        <span className="mt-0.5 block text-[12.5px] leading-normal text-ink3"><MathText text={spec.summary} /></span>
      </figcaption>
      <RenderGuard fallback={<p className="m-0 whitespace-pre-wrap text-[13px] text-ink2">{textVersion}</p>} onError={() => {
        if (ref) logVisualEvent(ref, { event: "render_error", errorCode: "render_failed" });
      }}>
        <VisualBody spec={spec} callbacks={callbacks} />
      </RenderGuard>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink3">
        <details className="min-w-0 flex-1">
          <summary className="cursor-pointer select-none hover:text-ink2">Text version</summary>
          <p className="mt-1.5 mb-0 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink2">{textVersion}</p>
        </details>
        <span className="flex items-center gap-1.5" role="group" aria-label="Was this helpful?">
          <span>Helpful?</span>
          <button
            type="button"
            aria-pressed={thumbs === 1}
            onClick={() => rate(1)}
            className={`rounded px-1.5 py-0.5 ${thumbs === 1 ? "bg-accent-soft text-accent-ink" : "hover:bg-line-soft"}`}
          >
            Yes
          </button>
          <button
            type="button"
            aria-pressed={thumbs === -1}
            onClick={() => rate(-1)}
            className={`rounded px-1.5 py-0.5 ${thumbs === -1 ? "bg-line-soft text-ink" : "hover:bg-line-soft"}`}
          >
            No
          </button>
        </span>
      </div>
    </figure>
  );
}

function VisualBody({ spec, callbacks }: { spec: VisualSpec; callbacks: VisualCallbacks }) {
  switch (spec.kind) {
    case "function_plot":
      return <FunctionPlot spec={spec} callbacks={callbacks} />;
    case "distribution_explorer":
      return <DistributionExplorer spec={spec} callbacks={callbacks} />;
    case "step_reveal":
      return <StepReveal spec={spec} callbacks={callbacks} />;
    case "labeled_diagram":
      return <LabeledDiagram spec={spec} />;
    case "quiz":
      return <Quiz spec={spec} callbacks={callbacks} />;
    case "flashcards":
      return <Flashcards spec={spec} callbacks={callbacks} />;
    case "html":
      return <HtmlVisual spec={spec} callbacks={callbacks} />;
  }
}

/** Space held for a visual while the rest of it arrives. */
export function VisualPlaceholder() {
  return (
    <div
      role="status"
      className="my-3 flex h-[220px] items-center justify-center rounded-lg border border-dashed border-line bg-rail text-[12.5px] text-ink3"
    >
      <span className="mr-2 h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent" />
      Getting a visual ready…
    </div>
  );
}

interface GuardProps {
  children: ReactNode;
  fallback: ReactNode;
  onError: () => void;
}

/** Shows the text version instead of a visual that fails to draw. */
class RenderGuard extends Component<GuardProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn("[visuals] a visual failed to draw:", error);
    this.props.onError();
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
