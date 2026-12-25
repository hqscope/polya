"use client";

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { conversationTitle, relativeTime } from "@/lib/conversations";
import { passageExcerpt } from "@/lib/materials";
import { MESSAGE_RESULTS, messageHref, searchExams, searchMessages, type ExamHit, type MessageHit } from "@/lib/message-search";
import type { SavedAnswer } from "@/lib/saved-answers";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

/** Exams and messages in every course that contain what was searched for. */
export default function MessageResults({ userId, query, now, keepDraft, canJump, onJump, onDismiss }: {
  userId: string;
  query: string;
  now: Date;
  keepDraft: boolean;
  canJump: (message: SavedAnswer) => boolean;
  onJump: (message: SavedAnswer) => void;
  onDismiss: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{
    query: string; version: number; hits: { exams: ExamHit[]; messages: MessageHit[] } | null;
  } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const db = createBrowserSupabaseClient();
      const search = { userId, query, signal: abort.signal };
      Promise.all([searchExams(db, search), searchMessages(db, search)]).then(
        ([exams, messages]) => { if (!abort.signal.aborted) setFound({ query, version, hits: { exams, messages } }); },
        () => { if (!abort.signal.aborted) setFound({ query, version, hits: null }); },
      );
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [userId, query, version]);

  const shown = found?.query === query && found.version === version ? found : null;
  const { exams, messages } = shown?.hits ?? { exams: [], messages: [] };
  const headingStyle = "m-0 px-3 py-1.5 text-[12px] font-semibold text-ink2 outline-none";
  const rowStyle = "block rounded-lg px-3 py-2.5 text-sm hover:bg-rail focus-visible:bg-rail";
  const opensNewTab = <>
    <ExternalLink size={12} aria-hidden className="shrink-0 self-center text-ink2" /><span className="sr-only">Opens in a new tab</span>
  </>;

  return (
    <>
      {exams.length > 0 && (
        <section aria-label="Exams">
          <h3 className={headingStyle}>Exams</h3>
          <ul className="m-0 list-none p-0">
            {exams.map((exam) => (
              <li key={exam.id}>
                <Link prefetch={false} href={`/app/courses/${exam.course}/study/${exam.id}`} onClick={onDismiss} className={rowStyle}
                  target={keepDraft ? "_blank" : undefined} rel={keepDraft ? "noopener noreferrer" : undefined}>
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{exam.title}</span>
                    {keepDraft && opensNewTab}
                  </span>
                  <span className="block truncate text-xs leading-5 text-ink2">{exam.courseName}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="In your messages" className="pb-3">
        <div className="flex flex-wrap items-baseline text-xs text-ink2">
          <h3 ref={heading} tabIndex={-1} className={headingStyle}>In your messages</h3>
          <span role="status">
            {!shown ? "Searching all your courses…" : !shown.hits ? "Couldn’t search your messages and exams." :
              !messages.length ? "No matches." : messages.length === MESSAGE_RESULTS ? `Newest ${MESSAGE_RESULTS}` : messages.length}
          </span>
          {shown && !shown.hits ? (
            <button type="button" className="ml-2 min-h-8 cursor-pointer font-medium text-accent-ink underline"
              onClick={() => { setVersion(version + 1); heading.current?.focus(); }}>Try again</button>
          ) : null}
        </div>
        <ul className="m-0 list-none p-0">
          {messages.map((hit) => {
            const here = canJump(hit);
            const newTab = keepDraft && !here;
            return (
              <li key={hit.id}>
                <Link prefetch={false} scroll={false} href={messageHref(hit)} className={rowStyle}
                  target={newTab ? "_blank" : undefined} rel={newTab ? "noopener noreferrer" : undefined} onClick={(event) => {
                    if (here) event.preventDefault();
                    onDismiss();
                    if (here) onJump(hit);
                  }}>
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{conversationTitle(hit.title)}</span>
                    {newTab && opensNewTab}
                    <span className="shrink-0 text-xs text-ink2">{relativeTime(hit.created, now)}</span>
                  </span>
                  <span className="block truncate text-xs leading-5 text-ink2">
                    {[hit.courseName, hit.exam && "Exam study"].filter(Boolean).join(" · ")}
                  </span>
                  <span className="line-clamp-2 text-[13px] leading-5 wrap-anywhere text-ink2">
                    <span className="font-medium">{hit.mine ? "You" : "Polya"}: </span>{passageExcerpt(hit.content, query)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
