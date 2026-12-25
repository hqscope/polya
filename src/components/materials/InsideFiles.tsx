"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import type { CourseFileHit, PassageHit } from "@/lib/material-data";
import { canReadMaterial, type Material } from "@/lib/materials";

async function findInFiles<T>(courseId: string, search: { query: string; other?: boolean }, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/app/courses/${courseId}/materials/find`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(search),
    signal,
  });
  if (!response.ok) throw new Error("search-unavailable");
  return (await response.json()) as T;
}

const rowStyle = "flex w-full min-w-0 items-center gap-3 px-3 py-3 text-left hover:bg-rail sm:px-4";

/** Passages that mention what was searched for, across the files the student can open. */
export default function InsideFiles({ courseId, query, allowed, open }: {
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
      findInFiles<{ mode: string; hits: PassageHit[] }>(courseId, { query }, abort.signal).then(
        (result) => { if (!abort.signal.aborted) setFound({ query, version, ...result }); },
        () => { if (!abort.signal.aborted) setFound({ query, version, mode: "", hits: null }); },
      );
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [courseId, query, version]);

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
                className={`cursor-pointer ${rowStyle}`}>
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

/** Files in the student's other courses that match, by name or by what's in them. */
export function OtherCourseFiles({ courseId, query }: { courseId: string; query: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{ query: string; version: number; hits: CourseFileHit[] | null } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    // Later than this course's own results: it asks once for every other course.
    const timer = setTimeout(() => {
      findInFiles<CourseFileHit[]>(courseId, { query, other: true }, abort.signal).then(
        (hits) => { if (!abort.signal.aborted) setFound({ query, version, hits }); },
        () => { if (!abort.signal.aborted) setFound({ query, version, hits: null }); },
      );
    }, 600);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [courseId, query, version]);

  const current = found?.query === query ? found : null;
  const retrying = current?.version !== version;
  // Quiet when nothing matches, unless the student just asked to try again.
  if (!current || (current.hits?.length === 0 && version === 0)) return null;
  return (
    <section aria-label="In your other courses" className="mt-5">
      <h3 ref={heading} tabIndex={-1} className="mb-2 text-[14px] outline-none">In your other courses</h3>
      {retrying || current.hits?.length === 0 ? (
        <p role="status" className="m-0 text-[12px] text-ink2">{retrying ? "Searching…" : "No files match."}</p>
      ) : !current.hits ? (
        <p role="status" className="m-0 text-[12px] text-ink2">
          Couldn’t search your other courses.{" "}
          <button type="button" className="min-h-8 cursor-pointer font-semibold text-accent-ink hover:underline"
            onClick={() => { setVersion(version + 1); heading.current?.focus(); }}>Try again</button>
        </p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          {current.hits.map((hit) => (
            <li key={hit.unitId ?? hit.sourceId} className="border-b border-line-soft last:border-0">
              <Link prefetch={false} className={rowStyle}
                href={`/app/courses/${hit.course}/materials?open=${hit.sourceId}${hit.unitId ? `&unit=${hit.unitId}` : ""}`}>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-[13.5px] font-semibold text-ink">{hit.title}</span>
                  <span className="truncate text-[12px] text-ink2">{[hit.courseName, hit.location].filter(Boolean).join(" · ")}</span>
                  {hit.excerpt ? <span className="line-clamp-2 text-[13px] leading-normal text-ink2 [overflow-wrap:anywhere]">{hit.excerpt}</span> : null}
                </span>
                <ChevronRight size={15} className="shrink-0 text-ink3" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
