"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

import { conversationTitle, relativeTime } from "@/lib/conversations";
import { passageExcerpt } from "@/lib/materials";
import { MESSAGE_RESULTS, searchMessages, type MessageHit } from "@/lib/message-search";
import type { SavedAnswer } from "@/lib/saved-answers";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

/** Questions and replies that contain what was searched for. */
export default function MessageResults({ userId, courseId, query, now, keepDraft, canJump, onJump, onDismiss }: {
  userId: string;
  courseId: string;
  query: string;
  now: Date;
  keepDraft: boolean;
  canJump: (message: SavedAnswer) => boolean;
  onJump: (message: SavedAnswer) => void;
  onDismiss: () => void;
}) {
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{ query: string; version: number; hits: MessageHit[] | null } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      searchMessages(createBrowserSupabaseClient(), { userId, courseId, query, signal: abort.signal }).then(
        (hits) => { if (!abort.signal.aborted) setFound({ query, version, hits }); },
        () => { if (!abort.signal.aborted) setFound({ query, version, hits: null }); },
      );
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [userId, courseId, query, version]);

  const shown = found?.query === query && found.version === version ? found : null;
  const hits = shown?.hits ?? [];
  return (
    <section aria-label="In your messages" className="px-2 pb-3">
      <div className="flex flex-wrap items-baseline gap-x-2 px-3 py-1.5 text-xs text-ink2">
        <h3 className="m-0 text-[12px] font-semibold">In your messages</h3>
        <span role="status">
          {!shown ? "Searching…" : !shown.hits ? "Couldn’t search your messages." :
            !hits.length ? "No matches." : hits.length === MESSAGE_RESULTS ? `Newest ${MESSAGE_RESULTS}` : hits.length}
        </span>
        {shown && !shown.hits ? (
          <button type="button" className="min-h-8 cursor-pointer font-medium text-accent-ink underline"
            onClick={() => setVersion(version + 1)}>Try again</button>
        ) : null}
      </div>
      <ul className="m-0 list-none p-0">
        {hits.map((hit) => {
          const here = canJump(hit);
          const newTab = keepDraft && !here;
          return (
            <li key={hit.id}>
              <Link prefetch={false} scroll={false} href={`/app/courses/${courseId}?c=${hit.thread}&answer=${hit.id}`}
                target={newTab ? "_blank" : undefined} rel={newTab ? "noopener noreferrer" : undefined} onClick={(event) => {
                  if (here) event.preventDefault();
                  onDismiss();
                  if (here) onJump(hit);
                }}
                className="block rounded-lg px-3 py-2.5 text-sm hover:bg-rail focus-visible:bg-rail">
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{conversationTitle(hit.title)}</span>
                  {newTab && <><ExternalLink size={12} aria-hidden className="shrink-0 self-center text-ink2" /><span className="sr-only">Opens in a new tab</span></>}
                  <span className="shrink-0 text-xs text-ink2">{relativeTime(hit.created, now)}</span>
                </span>
                <span className="mt-0.5 line-clamp-2 text-[13px] leading-5 wrap-anywhere text-ink2">
                  <span className="font-medium">{hit.mine ? "You" : "Polya"}: </span>{passageExcerpt(hit.content, query)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
