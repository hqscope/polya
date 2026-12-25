"use client";

import { BookOpen } from "lucide-react";
import { useEffect, useState } from "react";

import { foundReadings, sourceLocation } from "@/lib/citations";
import type { TutorSource } from "@/lib/sse";

const SLOW_MS = 20_000;

export default function WaitingReply({ searching, photo, sources, onOpen }: {
  /** Until the course passages for this answer arrive. */
  searching: boolean;
  photo: boolean;
  sources: readonly TutorSource[];
  onOpen: (n: number) => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  const readings = foundReadings(sources);
  const step = !searching ? "Working on your answer…" : photo ? "Looking at your photo…" : "Reading your course materials…";

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p role="status" className="m-0 flex items-center gap-[9px] text-[12.5px] text-ink2">
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 animate-dot-pulse rounded-full bg-accent" />
        {step}{slow ? " This one is taking a while." : ""}
      </p>
      {readings.length > 0 ? (
        <section aria-label="Readings for this answer" className="flex min-w-0 animate-fade-up flex-col gap-1.5 lg:hidden">
          <ul className="m-0 flex list-none flex-col overflow-hidden rounded-lg border border-line bg-surface p-0">
            {readings.map((source) => (
              <li key={source.n} className="border-b border-line-soft last:border-0">
                <button type="button" onClick={() => onOpen(source.n)}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-3 text-left text-[13px] hover:bg-rail">
                  <BookOpen size={14} aria-hidden className="shrink-0 text-accent-ink" />
                  <span className="min-w-0 flex-1 truncate font-medium">{source.title}</span>
                  <span className="max-w-[40%] shrink-0 truncate text-[12px] text-ink2">{sourceLocation(source)}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="m-0 text-[12px] text-ink2">
            Read {readings.length === 1 ? "this" : "these"} while you wait.
          </p>
        </section>
      ) : null}
    </div>
  );
}
