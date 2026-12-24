"use client";

import { ArrowLeft, Check, Layers, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { conversationTitle } from "@/lib/conversations";
import type { SavedAnswer } from "@/lib/saved-answers";
import { advanceRecall, recallDeck, recallRound, ROUND_SIZE, type RecallAction, type RecallRound } from "@/lib/saved-recall";
import RichText from "./RichText";

interface Props {
  matches: string[];
  answers: Map<string, SavedAnswer>;
  status: ReactNode;
  children: ReactNode;
  openOriginal: (answer: SavedAnswer) => ReactNode;
}

const count = (n: number) => Math.min(n, ROUND_SIZE);

export default function SavedAnswerRecall({ matches, answers, status, children, openOriginal }: Props) {
  const [round, setRound] = useState<RecallRound | null>(null);
  const launch = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLHeadingElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (returning.current) {
      launch.current?.focus();
      returning.current = false;
    }
    summary.current?.focus();
  }, [round]);

  if (!round) {
    const deck = recallDeck(matches, answers);
    return <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 px-5 py-2 text-xs leading-relaxed text-ink2">
        <div role="status" className="min-w-0 flex-1 basis-32 py-1">{status}</div>
        {deck.length > 0 && (
          <button ref={launch} type="button" onClick={() => setRound(recallRound(deck))}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-accent-soft px-3 font-semibold text-accent-ink hover:underline">
            <Layers aria-hidden size={15} /> Practice {count(deck.length)} {deck.length === 1 ? "answer" : "answers"}
          </button>
        )}
      </div>
      {children}
    </>;
  }

  const { index, cards, revealed, remaining, missed } = round;
  const answer = answers.get(cards[index]);
  function finish() {
    returning.current = true;
    setRound(null);
  }
  function act(action: RecallAction) {
    setRound((current) => current && advanceRecall(current, action));
  }
  const progress = answer ? `Card ${index + 1} of ${cards.length}` : "Round complete";
  return (
    <section aria-label="Recall practice" className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-3 text-sm">
      <div className="my-1 flex items-center justify-between gap-2 text-xs text-ink2">
        <button type="button" onClick={finish}
          className="inline-flex min-h-8 items-center gap-1 font-medium text-accent-ink hover:underline">
          <ArrowLeft aria-hidden size={14} /> Back to results
        </button>
        <span className="tabular-nums">{progress}</span>
      </div>
      {answer ? (
        <RecallCard key={answer.id} answer={answer} revealed={revealed} act={act}
          progress={progress} original={openOriginal(answer)} />
      ) : (
        <div className="rounded-xl bg-accent-soft p-4">
          <h3 tabIndex={-1} ref={summary} className="m-0 text-base font-semibold">
            You recalled {cards.length - missed.length} of {cards.length}.
          </h3>
          <p className="mt-1 mb-0 text-[13px] leading-relaxed text-ink2">
            {missed.length ? "Try the ones you missed while they’re fresh." : "Try explaining one of them to a classmate."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!!missed.length && <button type="button" className="button-primary" onClick={() => act("repeat")}>
              <RotateCcw aria-hidden size={14} /> Retry {missed.length}
            </button>}
            {!!remaining.length && <button type="button" className="button-secondary" onClick={() => act("next")}>
              Next {count(remaining.length)}
            </button>}
            {!missed.length && !remaining.length && <button type="button" className="button-primary" onClick={finish}>
              Done
            </button>}
          </div>
        </div>
      )}
    </section>
  );
}

function RecallCard({ answer, progress, revealed, act, original }: {
  answer: SavedAnswer;
  progress: string;
  revealed: boolean;
  act: (action: RecallAction) => void;
  original: ReactNode;
}) {
  // The scratch answer lives only for this card, separate from the chat draft.
  const [attempt, setAttempt] = useState("");
  const [source, setSource] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const explanation = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    (revealed ? explanation : heading).current?.focus();
  }, [revealed]);

  return <>
    <h3 ref={heading} tabIndex={-1} className="m-0 text-base leading-snug font-semibold wrap-anywhere">
      <span className="sr-only">{progress}. </span>
      {answer.title?.trim() ? conversationTitle(answer.title) : "What do you remember from this reply?"}
    </h3>
    {!revealed ? (
      <>
        <p className="mt-1 mb-2 text-[13px] leading-5 text-ink2">Explain the idea from memory.</p>
        <textarea aria-label="Your attempt" placeholder="Try an example (optional)" value={attempt}
          onChange={(e) => setAttempt(e.target.value)} rows={2} spellCheck={false} autoComplete="off"
          aria-describedby="recall-note"
          className="block w-full resize-y rounded-lg border border-line bg-rail px-3 py-1.5 text-base outline-none focus:border-accent sm:text-sm sm:min-h-24" />
        <p id="recall-note" className="mt-1 mb-2 text-xs leading-relaxed text-ink2">
          Private. Clears when you leave this card.
        </p>
        <button type="button" onClick={() => act("reveal")} className="button-primary w-full">Reveal answer</button>
      </>
    ) : (
      <>
        {!!attempt.trim() && <div className="mt-3 rounded-lg bg-rail p-3">
          <h4 className="m-0 text-xs font-semibold text-ink2">Your attempt</h4>
          <p className="mt-1 mb-0 whitespace-pre-wrap wrap-anywhere">{attempt}</p>
        </div>}
        <h4 ref={explanation} tabIndex={-1} className="mt-3 mb-1 text-xs font-semibold text-accent-ink">Saved explanation</h4>
        <div className="overflow-x-auto leading-relaxed wrap-anywhere">
          <RichText text={answer.content} onCite={setSource} activeCitation={source} />
        </div>
        <div className="mt-1 text-xs text-accent-ink">
          <span role="status">{source && `See source ${source} in the original thread. `}</span>
          {original}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="button-secondary flex-1" onClick={() => act("again")}>
            <RotateCcw aria-hidden size={14} /> Again
          </button>
          <button type="button" className="button-primary flex-1" onClick={() => act("got-it")}>
            <Check aria-hidden size={15} /> Got it
          </button>
        </div>
      </>
    )}
  </>;
}
