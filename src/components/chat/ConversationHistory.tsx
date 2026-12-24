"use client";

import Link from "next/link";
import { Bookmark, History, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import { conversationTitle, relativeTime, type ConversationRow } from "@/lib/conversations";
import { courseMatches, courseWords } from "@/lib/course-search";
import type { SavedAnswer } from "@/lib/saved-answers";
import type { SavedAnswers } from "./useSavedAnswers";
import SavedAnswerResults from "./SavedAnswerResults";

interface Props {
  courseId: string;
  userId: string;
  current?: string;
  disabled: boolean;
  saved: SavedAnswers;
  keepDraft: boolean;
  canJump: (answer: SavedAnswer) => boolean;
  onJump: (answer: SavedAnswer) => void;
}

export default function ConversationHistory(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={props.disabled} aria-haspopup="dialog" aria-label="Conversation history"
        title="Conversation history and saved answers" onClick={() => setOpen(true)}
        className="button-secondary flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-[12.5px] disabled:opacity-50">
        <History size={15} aria-hidden />
        <span className="hidden xl:inline">History</span>
      </button>
      {open && <HistoryDialog {...props} onDismiss={() => setOpen(false)} />}
    </>
  );
}

function HistoryDialog({ courseId, userId, current, saved, keepDraft, canJump, onJump, onDismiss }: Props & { onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [showSaved, setShowSaved] = useState(false);
  const [answerText, setAnswerText] = useState("");
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [progress, setProgress] = useState<"loading" | "ready" | "failed">("loading");
  const [version, setVersion] = useState(0);
  const [now] = useState(() => new Date());
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const viewport = window.visualViewport;
    function fit() {
      if (!viewport) return;
      // The on-screen keyboard can cover the bottom of the layout viewport.
      // Center the dialog in the visible portion, leaving room for results.
      element.style.top = `${viewport.offsetTop}px`;
      element.style.bottom = `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`;
      element.style.setProperty("--history-height", `${Math.min(viewport.height - 20, Math.max(380, window.innerHeight * 0.7))}px`);
    }
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    element.querySelector("input")?.focus();
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      element.close();
    };
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      const db = createBrowserSupabaseClient();
      const seen = new Map<string, ConversationRow>();
      let offset = 0;
      for (;;) {
        const { data, error, count } = await db.from("polya_conversations")
          .select("id, title, last_message_at", { count: "exact" })
          .eq("user_id", userId).eq("course_id", courseId)
          .is("exam_id", null).not("last_message_at", "is", null)
          .order("last_message_at", { ascending: false }).order("id")
          .range(offset, offset + 249).abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (error || !data) throw new Error("history-unavailable");
        const priorCount = seen.size;
        for (const row of data) seen.set(row.id, row);
        offset += data.length;
        setRows([...seen.values()]);
        if (!data.length || (count !== null && offset >= count)) break;
        if (priorCount === seen.size) throw new Error("history-stalled");
      }
      setProgress("ready");
    }
    load().catch(() => { if (!abort.signal.aborted) setProgress("failed"); });
    return () => abort.abort();
  }, [courseId, userId, version]);

  const words = courseWords(text);
  const matches = rows.filter((row) => courseMatches(words, row.title || "Conversation"));
  return (
    <dialog ref={dialog} onCancel={(e) => { e.preventDefault(); onDismiss(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onDismiss(); }}
      aria-labelledby="chat-history-title"
      className="m-auto w-[min(520px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/25">
      <div className="flex max-h-[min(var(--history-height,70dvh),620px)] flex-col">
        <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-2">
          <h2 className="m-0 text-[17px] font-[650]" id="chat-history-title">Conversation history</h2>
          <button type="button" aria-label="Close conversation history" onClick={onDismiss}
            className="flex size-9 items-center justify-center rounded-md text-ink2 hover:bg-rail"><X size={17} aria-hidden /></button>
        </div>
        <div role="group" aria-label="History view" className="mx-5 mb-3 flex shrink-0 gap-1 rounded-lg bg-rail p-1 text-xs font-medium text-ink2">
          <button type="button" aria-pressed={!showSaved} onClick={() => setShowSaved(false)}
            className="min-h-8 flex-1 rounded-md aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-card">Conversations</button>
          <button type="button" aria-pressed={showSaved} onClick={() => setShowSaved(true)}
            className="flex min-h-8 flex-1 items-center justify-center gap-1 rounded-md aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-card">
            <Bookmark size={14} className="hidden sm:inline" aria-hidden />
            Saved answers {saved.ids.length > 0 && <span aria-hidden className="text-[11px] text-ink2">{saved.ids.length}</span>}
          </button>
        </div>
        <label className="mx-5 flex shrink-0 items-center gap-2 rounded-lg border border-line px-3 focus-within:border-accent">
          <Search className="shrink-0 text-ink3" size={16} aria-hidden />
          <input type="search" value={showSaved ? answerText : text}
            onChange={(e) => showSaved ? setAnswerText(e.target.value) : setText(e.target.value)}
            aria-label={showSaved ? "Search saved answers" : "Search conversation titles"}
            placeholder={showSaved ? "Search answers or titles" : "Search titles in this course"}
            className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" />
        </label>
        {showSaved ? <SavedAnswerResults courseId={courseId} userId={userId} now={now} saved={saved}
          keepDraft={keepDraft} canJump={canJump} onJump={onJump} text={answerText} onDismiss={onDismiss} /> : <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs text-ink2" role="status">
            {progress === "loading" ? "Loading conversations…" : progress === "failed" ? "Couldn’t load all conversations." :
              rows.length === 0 ? "Your first conversation will appear here after Polya replies." :
              matches.length === 0 ? "No matching titles. Try a shorter search." :
              `${matches.length} ${matches.length === 1 ? "conversation" : "conversations"}`}
            {progress === "failed" && <button type="button" className="font-medium text-accent-ink underline"
              onClick={() => { setProgress("loading"); setVersion((v) => v + 1); }}>Try again</button>}
          </div>
          <ul className="m-0 min-h-0 list-none overflow-y-auto overscroll-contain px-2 pb-3">
            {matches.map((row) => (
              <li key={row.id}>
                <Link prefetch={false} aria-current={row.id === current ? "page" : undefined}
                  href={`/app/courses/${courseId}?c=${row.id}`} onClick={onDismiss}
                  className="flex items-baseline gap-4 rounded-lg px-3 py-3 hover:bg-rail focus-visible:bg-rail aria-[current=page]:bg-accent-soft">
                  <span className="min-w-0 flex-1 text-sm leading-5 font-medium break-words">{conversationTitle(row.title)}</span>
                  <span className="shrink-0 text-xs text-ink2">{row.id === current ? "Current" : row.last_message_at && relativeTime(row.last_message_at, now)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>}
      </div>
    </dialog>
  );
}
