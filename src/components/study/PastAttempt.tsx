"use client";

import { useEffect, useState } from "react";

import QuestionCard from "@/components/study/QuestionCard";
import { gradedFromRows, type AttemptForCard } from "@/lib/coach";
import type { PracticeItem } from "@/lib/practice-set";
import type { TutorSource } from "@/lib/sse";
import type { GradedAttempt, PartResponse } from "@/lib/study";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

type Card = { graded: GradedAttempt; responses: PartResponse[] };

/** The student's last try at a question, with the worked solution it unlocked. */
export default function PastAttempt({ courseId, item, onOpenSource }: {
  courseId: string;
  item: PracticeItem;
  onOpenSource: (source: TutorSource) => void;
}) {
  const [version, setVersion] = useState(0);
  const [card, setCard] = useState<Card | "failed" | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    async function load(): Promise<Card> {
      const db = createBrowserSupabaseClient();
      const [attempts, keys, question] = await Promise.all([
        db.from("polya_practice_attempts").select("question_id, responses, results, score, all_correct, created_at")
          .eq("question_id", item.id).order("created_at", { ascending: false }).limit(1).abortSignal(abort.signal),
        db.from("polya_practice_keys").select("question_id, answers, explanation").eq("question_id", item.id).abortSignal(abort.signal),
        db.from("polya_practice_questions").select("sources").eq("id", item.id).abortSignal(abort.signal).maybeSingle(),
      ]);
      if (attempts.error || keys.error || question.error) throw new Error("attempt-unavailable");
      const found = gradedFromRows(attempts.data as AttemptForCard[], keys.data,
        () => (question.data?.sources ?? []) as TutorSource[]).get(item.id);
      if (!found) throw new Error("attempt-unavailable");
      return found;
    }
    load().then(
      (found) => { if (!abort.signal.aborted) setCard(found); },
      () => { if (!abort.signal.aborted) setCard("failed"); },
    );
    return () => abort.abort();
  }, [item.id, version]);

  if (!card || card === "failed") {
    return (
      <p role="status" className="m-0 text-[12.5px] text-ink2">
        {card ? "Couldn’t open your last try. " : "Opening your last try…"}
        {card ? (
          <button type="button" className="min-h-8 cursor-pointer font-semibold text-accent-ink underline"
            onClick={() => { setCard(null); setVersion(version + 1); }}>Try again</button>
        ) : null}
      </p>
    );
  }
  return (
    <QuestionCard courseId={courseId} question={item} graded={card.graded} initialResponses={card.responses}
      onGraded={() => undefined} onReported={() => undefined}
      onCite={(n) => {
        const source = card.graded.sources.find((s) => s.n === n);
        if (source) onOpenSource(source);
      }} />
  );
}
