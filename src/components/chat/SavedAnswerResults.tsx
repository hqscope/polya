"use client";

import Link from "next/link";
import { BookmarkMinus, ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { conversationTitle, relativeTime } from "@/lib/conversations";
import { courseMatches, courseWords } from "@/lib/course-search";
import { matchSavedAnswer, type SavedAnswer } from "@/lib/saved-answers";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import SavedAnswerRecall from "./SavedAnswerRecall";
import type { SavedAnswers } from "./useSavedAnswers";

interface Props {
  userId: string;
  courseId: string;
  saved: SavedAnswers;
  text: string;
  now: Date;
  keepDraft: boolean;
  canJump: (answer: SavedAnswer) => boolean;
  onJump: (answer: SavedAnswer) => void;
  onDismiss: () => void;
}

async function readAnswers(userId: string, courseId: string, ids: string[], signal: AbortSignal) {
  const db = createBrowserSupabaseClient();
  const rows = new Map<string, SavedAnswer>();
  // Keep the request URL short. Ask only for saved assistant text and
  // thread labels. Omit attachments, photo paths, sources and exam data.
  for (let start = 0; start < ids.length; start += 30) {
    const batch = ids.slice(start, start + 30);
    const { data, error } = await db.from("polya_messages")
      .select("id,user_id,role,conversation_id,content,created_at,polya_conversations!inner(id,user_id,course_id,exam_id,title)")
      .eq("user_id", userId).eq("role", "assistant").in("id", batch)
      .eq("polya_conversations.user_id", userId).eq("polya_conversations.course_id", courseId)
      .is("polya_conversations.exam_id", null).abortSignal(signal);
    if (signal.aborted || error || !data) throw new Error("saved-answers-unavailable");
    for (const row of data) {
      const answer = matchSavedAnswer(row, userId, courseId);
      if (answer && batch.includes(answer.id)) rows.set(answer.id, answer);
    }
  }
  return rows;
}

export default function SavedAnswerResults(props: Props) {
  // Never reuse loaded explanations or recall progress across account or course switches.
  return <CourseAnswers key={`${props.userId}.${props.courseId}`} {...props} />;
}

function CourseAnswers({
  userId, courseId, saved, text, now, keepDraft, canJump, onJump, onDismiss,
}: Props) {
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{
    ids: string[];
    version: number;
    answers: Map<string, SavedAnswer> | null;
  } | null>(null);
  const { ids } = saved;

  useEffect(() => {
    if (!ids.length) return;
    const abort = new AbortController();
    readAnswers(userId, courseId, ids, abort.signal).then(
      (answers) => { if (!abort.signal.aborted) setLoaded({ ids, version, answers }); },
      () => { if (!abort.signal.aborted) setLoaded({ ids, version, answers: null }); },
    );
    return () => abort.abort();
  }, [userId, courseId, ids, version]);

  const rows = loaded?.ids === ids && loaded.version === version ? loaded.answers : undefined;
  const words = courseWords(text);
  const matches = ids.filter((id) => {
    const answer = rows?.get(id);
    return answer ? courseMatches(words, answer.title, answer.content) : !text.trim();
  });
  const anotherTab = keepDraft && matches.some((id) => {
    const answer = rows?.get(id);
    return answer && !canJump(answer);
  });

  function openAnswer(answer: SavedAnswer, children: ReactNode, className: string) {
    return canJump(answer) ? (
      <button type="button" className={className}
        onClick={() => { onDismiss(); onJump(answer); }}>{children}</button>
    ) : (
      <Link prefetch={false} scroll={false} className={className}
        href={`/app/courses/${courseId}?c=${answer.thread}&answer=${answer.id}`}
        target={keepDraft ? "_blank" : undefined} rel={keepDraft ? "noopener noreferrer" : undefined}
        onClick={onDismiss}>
        {children}
        {keepDraft && <span className="sr-only">Opens in a new tab</span>}
      </Link>
    );
  }

  if (!rows) return (
    <div role="status" className="px-5 py-3 text-xs leading-relaxed text-ink2">
      {saved.unavailable ? "This browser is blocking storage. Allow it to save answers." :
        !ids.length ? saved.account === "loading" ? "Loading saved answers…" :
          saved.account === "failed" ? <>Couldn’t check your account for saved answers.{" "}
            <button type="button" className="font-medium text-accent-ink underline" onClick={() => void saved.refresh()}>Try again</button></> :
          "Choose Save answer below a reply to find it here on any device." :
        rows === undefined ? "Loading saved answers…" :
        <>Couldn’t load saved answers.{" "}
          <button type="button" className="font-medium text-accent-ink underline"
            onClick={() => setVersion((v) => v + 1)}>Try again</button></>}
    </div>
  );
  const status = (
    <>
      {!matches.length ? "No matching answers. Try a shorter search." :
        anotherTab ? "Other chats open in a new tab to keep your draft here." :
        `${matches.length} saved${saved.account === "failed" ? " here. Your other devices will catch up when Polya can reach your account." : ""}`}
      {saved.error && <p className="m-0 mt-1 text-amber">{saved.error.message}</p>}
    </>
  );
  return (
    <SavedAnswerRecall key={text} status={status} matches={matches} answers={rows}
      openOriginal={(answer) => openAnswer(answer, <>
        Open chat {keepDraft && !canJump(answer) && <ExternalLink size={13} aria-hidden />}
      </>, "inline-flex min-h-9 items-center gap-1 font-semibold hover:underline")}>
      <ul className="m-0 min-h-0 list-none overflow-y-auto overscroll-contain px-2 pb-3">
        {matches.map((id) => {
          const answer = rows.get(id);
          const title = answer ? conversationTitle(answer.title) : "Unavailable answer";
          const summary = answer && <>
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
              {keepDraft && !canJump(answer) && <ExternalLink size={13} aria-hidden className="shrink-0 self-center text-ink2" />}
              <span className="shrink-0 text-xs text-ink2">{relativeTime(answer.created, now)}</span>
            </span>
            <span className="mt-1 line-clamp-2 text-[13px] leading-5 wrap-anywhere text-ink2">
              {answer.content.trim() || "Interactive explanation"}
            </span>
          </>;
          const style = "min-w-0 flex-1 rounded-lg px-3 py-3 text-left text-sm hover:bg-rail focus-visible:bg-rail";
          return (
            <li key={id} className="flex items-center gap-1">
              {!answer ? <span className="min-w-0 flex-1 px-3 py-3 text-sm text-ink2">This answer is no longer available.</span> :
                openAnswer(answer, summary, style)}
              <button type="button" className="mr-1 flex size-10 shrink-0 items-center justify-center rounded-lg text-ink2 hover:bg-rail"
                title="Remove saved answer" aria-label={`Remove saved answer · ${title}`}
                onClick={() => saved.change(id, false)}><BookmarkMinus size={17} aria-hidden /></button>
            </li>
          );
        })}
      </ul>
    </SavedAnswerRecall>
  );
}
