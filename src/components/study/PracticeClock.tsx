"use client";

import { Pause, Play, Timer } from "lucide-react";
import { useEffect, useReducer } from "react";

import { formatRemaining } from "@/lib/mock-exam";
import { practiceClock, startClock, type PracticeMinutes } from "@/lib/practice-clock";

interface Props {
  minutes: PracticeMinutes;
  checking: boolean;
  onStop: () => void;
  onSummary: () => void;
}

const action = "inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[12.5px] font-medium hover:bg-surface disabled:opacity-50 sm:px-2";

export default function PracticeClock({ minutes, checking, onStop, onSummary }: Props) {
  const [clock, dispatch] = useReducer(practiceClock, minutes, (budget) => startClock(budget, performance.now()));
  const running = clock.runningSince !== null;
  const done = clock.left === 0;

  useEffect(() => {
    if (!running) return;
    const pause = () => dispatch({ type: "pause", now: performance.now() });
    const checkVisibility = () => { if (document.hidden) pause(); };
    checkVisibility();
    const timer = window.setInterval(() => dispatch({ type: "tick", now: performance.now() }), 1000);
    document.addEventListener("visibilitychange", checkVisibility);
    window.addEventListener("pagehide", pause);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkVisibility);
      window.removeEventListener("pagehide", pause);
    };
  }, [running]);

  return (
    <div className="rounded-[10px] border border-line-soft bg-rail px-1 py-0.5 sm:px-2">
      <div className="flex flex-wrap items-center justify-between sm:justify-start sm:gap-x-1">
        <span role="timer" aria-label="Practice time remaining" className="inline-flex min-h-10 items-center gap-1.5 px-1.5 text-[14px] font-semibold tabular-nums text-accent-ink">
          <Timer size={16} aria-hidden className="hidden min-[380px]:block" />{formatRemaining(clock.left)}
        </span>
        <button
          type="button"
          className={`${action} text-accent-ink`}
          onClick={() => dispatch({ type: done ? "extend" : running ? "pause" : "resume", now: performance.now() })}
        >
          {done ? "Add 5 min" : running ? (
            <><Pause size={13} aria-hidden className="hidden min-[380px]:block" />Pause</>
          ) : (
            <><Play size={13} aria-hidden className="hidden min-[380px]:block" />Resume</>
          )}
        </button>
        <button type="button" onClick={onStop} className={`${action} text-ink2`} aria-label="Continue untimed">
          <span className="sm:hidden">Untimed</span>
          <span className="hidden sm:inline">Continue untimed</span>
        </button>
        <button type="button" onClick={onSummary} disabled={checking} className={`${action} text-ink sm:ml-auto`} aria-label="See summary">
          <span className="sm:hidden">Summary</span>
          <span className="hidden sm:inline">See summary</span>
        </button>
      </div>
      <p role="status" className="m-0 px-2 text-[12.5px] leading-relaxed text-ink2 not-empty:pb-2">
        {done ? "Time’s up. Keep working or see your summary. Only answers you check count." :
          !running ? "Timer paused. Your answers stay here while this set is open." : null}
      </p>
    </div>
  );
}
