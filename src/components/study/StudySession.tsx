"use client";

import { ArrowUpRight, ChevronDown, ListChecks } from "lucide-react";
import { useState } from "react";

import { SESSION_MINUTES, studySession, type PrepStep, type SessionMinutes } from "@/lib/study-session";
import PartnerQuestion from "./PartnerQuestion";
import RecallCard from "./RecallCard";
import StudyTimeRequest from "./StudyTimeRequest";

// The checklist stays on this page. Only the selected duration leaves it: in
// the Mesh link, after the #, and in the optional Perch request.
export default function StudySession() {
  const [minutes, setMinutes] = useState<SessionMinutes>(30);
  const [done, setDone] = useState<ReadonlySet<PrepStep>>(new Set());
  const { steps, completed, minutesLeft } = studySession(minutes, done);

  function toggle(id: PrepStep) {
    const next = new Set(done);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setDone(next);
  }

  return (
    <details className="group/session text-[13px]">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 font-medium text-accent-ink hover:underline">
        <ListChecks size={16} aria-hidden />
        Plan a study session
        <ChevronDown size={14} aria-hidden className="group-open/session:rotate-180" />
      </summary>
      <div className="mt-1 flex flex-col gap-2 rounded-[10px] border border-line-soft bg-rail px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px]">Solo prep</h3>
          <div role="group" aria-label="Solo study time" className="flex gap-1 rounded-lg border border-line-soft bg-surface p-1">
            {SESSION_MINUTES.map((budget) => (
              <button type="button" key={budget} aria-pressed={minutes === budget} onClick={() => setMinutes(budget)}
                className={`min-h-9 cursor-pointer rounded-md px-2 text-[12px] font-semibold tabular-nums motion-safe:transition-colors ${
                  budget === minutes ? "bg-accent-soft text-accent-ink" : "text-ink2 hover:bg-rail hover:text-ink"
                }`}>
                {budget} min
              </button>
            ))}
          </div>
        </div>
        <ol className="m-0 list-none divide-y divide-line-soft p-0">
          {steps.map((step) => (
            <li key={step.id}>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2.5 leading-relaxed">
                <input type="checkbox" checked={done.has(step.id)} onChange={() => toggle(step.id)}
                  autoComplete="off" className="mt-0.5 size-4 shrink-0 cursor-pointer accent-accent" />
                <span className={done.has(step.id) ? "flex-1 text-ink2 line-through" : "flex-1"}>{step.text}</span>
                <span className="shrink-0 text-[12px] tabular-nums text-ink2">{step.minutes} min</span>
              </label>
            </li>
          ))}
        </ol>
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-2 text-[12px]">
          <span role="status" className="text-ink2">
            {minutesLeft ? `${completed} of ${steps.length} done · About ${minutesLeft} min left` : "Solo prep complete"}
          </span>
          {completed > 0 && (
            <button type="button" onClick={() => setDone(new Set())}
              className="min-h-9 cursor-pointer font-medium text-accent-ink hover:underline">
              Start over
            </button>
          )}
        </div>
        <div className="border-t border-line pt-2">
          <p className="m-0 text-[12.5px] leading-relaxed text-ink2">
            If your course allows it, study with someone. No account needed. Mesh opens with {minutes} minutes filled in, and you can change it before you invite anyone. Your course details and checklist stay here.
          </p>
          <a href={`https://mesh.canvascope.org/study#minutes=${minutes}`} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            className="inline-flex min-h-10 items-center gap-1 font-semibold text-accent-ink hover:underline">
            Find a time to study together
            <ArrowUpRight aria-hidden size={15} />
            <span className="sr-only"> in a new tab</span>
          </a>
          <StudyTimeRequest minutes={minutes} />
          <PartnerQuestion />
          <RecallCard />
        </div>
      </div>
    </details>
  );
}
