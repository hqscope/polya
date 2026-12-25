"use client";

import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";

import { searchPassages, type PassageHit } from "@/lib/material-data";
import { canReadMaterial, type Material } from "@/lib/materials";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

/** Passages that mention what was searched for, across the files the student can open. */
export default function InsideFiles({ userId, courseId, query, allowed, open }: {
  userId: string;
  courseId: string;
  query: string;
  /** Files the library's other filters leave in. */
  allowed: ReadonlyMap<string, Material>;
  open: (button: HTMLButtonElement, sourceId: string, unitId: string) => void;
}) {
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{ query: string; version: number; mode: string; hits: PassageHit[] | null } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      searchPassages(createBrowserSupabaseClient(), { userId, courseId, query, signal: abort.signal }).then(
        (result) => { if (!abort.signal.aborted) setFound({ query, version, ...result }); },
        () => { if (!abort.signal.aborted) setFound({ query, version, mode: "", hits: null }); },
      );
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [userId, courseId, query, version]);

  const current = found?.query === query && found.version === version ? found : null;
  const hits = current?.hits?.filter((hit) => {
    const file = allowed.get(hit.sourceId);
    return file && canReadMaterial(file, current.mode);
  }).slice(0, 8) ?? [];
  return (
    <section aria-label="Inside your files" className="mt-5">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 text-[12px] text-ink2">
        <h3 className="text-[14px] text-ink">Inside your files</h3>
        <span role="status">
          {!current ? "Searching…" : !current.hits ? "Couldn’t search inside your files." :
            !hits.length ? "No passages match." : `${hits.length} ${hits.length === 1 ? "passage" : "passages"}`}
        </span>
        {current && !current.hits ? (
          <button type="button" className="min-h-8 cursor-pointer font-semibold text-accent-ink hover:underline"
            onClick={() => setVersion(version + 1)}>Try again</button>
        ) : null}
      </div>
      {hits.length ? (
        <ul className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          {hits.map((hit) => (
            <li key={hit.unitId} data-material="" className="border-b border-line-soft last:border-0">
              <button type="button" onClick={(event) => open(event.currentTarget, hit.sourceId, hit.unitId)}
                className="flex w-full min-w-0 cursor-pointer items-center gap-3 px-3 py-3 text-left hover:bg-rail sm:px-4">
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-[13.5px] font-semibold">{hit.title}</span>
                    {hit.location ? <span className="shrink-0 text-[12px] text-ink2 tabular-nums">{hit.location}</span> : null}
                  </span>
                  <span className="line-clamp-2 text-[13px] leading-normal text-ink2 [overflow-wrap:anywhere]">{hit.excerpt}</span>
                </span>
                <ChevronRight size={15} className="shrink-0 text-ink3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
