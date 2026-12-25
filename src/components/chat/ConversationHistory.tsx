"use client";

import Link from "next/link";
import { Bookmark, ExternalLink, History, Pin, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";
import {
  conversationPinsKey, historyRow, matchingThreads, pinnedThreads, setThreadPin, type HistoryRow,
} from "@/lib/conversation-history";
import type { SavedAnswer } from "@/lib/saved-answers";
import type { CourseDraft } from "@/lib/question-draft";
import type { SavedAnswers } from "./useSavedAnswers";
import SavedAnswerResults from "./SavedAnswerResults";
import DraftResults from "./DraftResults";
import MessageResults from "./MessageResults";
import { messagePatterns } from "@/lib/message-search";

// Search all loaded titles, but keep the number of links and buttons in
// the initial tab order bounded for courses spanning several semesters.
const PAGE_SIZE = 50;

interface Props {
  courseId: string;
  userId: string;
  current?: string;
  disabled: boolean;
  saved: SavedAnswers;
  keepDraft: boolean;
  onResume: (target: CourseDraft) => string | null;
  canJump: (answer: SavedAnswer) => boolean;
  onJump: (answer: SavedAnswer) => void;
  /** Search the text of the open chat; left out when it has none. */
  onFind?: (text: string) => void;
}

export default function ConversationHistory(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button id="chat-history" type="button" disabled={props.disabled} aria-haspopup="dialog" aria-label="History"
        title="Chats, saved answers and drafts" onClick={() => setOpen(true)}
        className="button-secondary flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-[12.5px] disabled:opacity-50">
        <History size={15} aria-hidden />
        <span className="hidden xl:inline">History</span>
      </button>
      {open && <HistoryDialog key={`${props.userId}.${props.courseId}`} {...props} onDismiss={() => setOpen(false)} />}
    </>
  );
}

function HistoryDialog({ courseId, userId, current, saved, keepDraft, canJump, onJump, onResume, onFind, onDismiss }: Props & { onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [view, setView] = useState<"threads" | "saved" | "drafts">("threads");
  const showSaved = view === "saved";
  const showDrafts = view === "drafts";
  const [answerText, setAnswerText] = useState("");
  const [draftText, setDraftText] = useState("");
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [filter, setFilter] = useState("");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const list = useRef<HTMLUListElement>(null);
  const key = conversationPinsKey(userId, courseId);
  const [pins, setPins] = useState(() => {
    try { return pinnedThreads(key && window.localStorage.getItem(key)); } catch { return new Set<string>(); }
  });
  const [pinError, setPinError] = useState(false);
  const [progress, setProgress] = useState<"loading" | "ready" | "failed">("loading");
  const [version, setVersion] = useState(0);
  const [now] = useState(() => new Date());
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) setPins(pinnedThreads(e.newValue));
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);

  function pin(id: string, active: boolean, button: HTMLButtonElement) {
    try {
      if (!key) throw new Error("invalid-scope");
      setPins(setThreadPin(window.localStorage, key, id, active));
      setPinError(false);
      // Reordering the list can move the focused button out of view. In
      // Pinned, removing a row should leave keyboard focus on the next row.
      const hadFocus = document.activeElement === button;
      const next = button.closest("li")?.nextElementSibling?.querySelector("button[aria-pressed]");
      requestAnimationFrame(() => {
        if (!hadFocus || !list.current) return;
        const target = button.isConnected ? button : next instanceof HTMLElement && next.isConnected ? next :
          dialog.current?.querySelector("select");
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: "nearest" });
      });
    } catch { setPinError(true); }
  }

  function restartList() {
    setVisible(PAGE_SIZE);
    list.current?.scrollTo(0, 0);
  }
  // Closed while still on the page, so the browser hands focus back to the button that opened it.
  useLayoutEffect(() => {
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
      const seen = new Map<string, HistoryRow>();
      let offset = 0;
      for (;;) {
        const { data, error, count } = await db.from("polya_conversations")
          .select("id, user_id, course_id, exam_id, title, last_message_at", { count: "exact" })
          .eq("user_id", userId).eq("course_id", courseId)
          .is("exam_id", null).not("last_message_at", "is", null)
          .order("last_message_at", { ascending: false }).order("id")
          .range(offset, offset + 249).abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (error || !data) throw new Error("history-unavailable");
        const priorCount = seen.size;
        for (const row of data) {
          const entry = historyRow(row, userId, courseId, now);
          if (entry) seen.set(entry.id, entry);
        }
        offset += data.length;
        setRows([...seen.values()]);
        if (!data.length || (count !== null && offset >= count)) break;
        if (priorCount === seen.size) throw new Error("history-stalled");
      }
      setProgress("ready");
    }
    load().catch(() => { if (!abort.signal.aborted) setProgress("failed"); });
    return () => abort.abort();
  }, [courseId, userId, version, now]);

  const months = [...new Set(rows.map((row) => row.month))];
  const matches = matchingThreads(rows, text, filter, pins);
  const searching = messagePatterns(text).length > 0;
  const group = (row: HistoryRow) => pins.has(row.id) ? "Pinned in this browser" : row.section;
  return (
    <dialog ref={dialog} onCancel={(e) => { e.preventDefault(); onDismiss(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onDismiss(); }}
      aria-labelledby="chat-history-title"
      className="m-auto w-[min(520px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/25">
      <div className="flex max-h-[min(var(--history-height,70dvh),620px)] flex-col overflow-y-auto">
        <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-2">
          <h2 className="m-0 text-[17px] font-[650]" id="chat-history-title">History</h2>
          <button type="button" aria-label="Close history" onClick={onDismiss}
            className="flex size-9 items-center justify-center rounded-md text-ink2 hover:bg-rail"><X size={17} aria-hidden /></button>
        </div>
        <div role="group" aria-label="History view" className="mx-3 mb-3 flex shrink-0 gap-1 rounded-lg bg-rail p-1 text-xs font-medium text-ink2 sm:mx-5">
          <button type="button" aria-pressed={view === "threads"} onClick={() => setView("threads")}
            className="min-h-8 flex-1 rounded-md aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-card">Chats</button>
          <button type="button" aria-pressed={showSaved} onClick={() => setView("saved")}
            className="flex min-h-8 flex-1 items-center justify-center gap-1 rounded-md aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-card">
            <Bookmark size={14} className="hidden sm:inline" aria-hidden />
            Saved answers {saved.ids.length > 0 && <span aria-hidden className="text-[11px] text-ink2">{saved.ids.length}</span>}
          </button>
          <button type="button" aria-pressed={showDrafts} onClick={() => setView("drafts")}
            className="min-h-8 flex-1 rounded-md aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-card">Drafts</button>
        </div>
        <label className="mx-5 flex shrink-0 items-center gap-2 rounded-lg border border-line px-3 focus-within:border-accent">
          <Search className="shrink-0 text-ink3" size={16} aria-hidden />
          <input type="search" maxLength={120} value={showDrafts ? draftText : showSaved ? answerText : text}
            onChange={(e) => {
              if (showDrafts) setDraftText(e.target.value);
              else if (showSaved) setAnswerText(e.target.value);
              else { setText(e.target.value); restartList(); }
            }}
            aria-label={showDrafts ? "Search drafts" : showSaved ? "Search saved answers" : "Search chats in all your courses"}
            placeholder={showDrafts ? "Search drafts in this tab" : showSaved ? "Search answers or titles" : "Search all your courses"}
            autoComplete="off"
            className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" />
        </label>
        {showDrafts ? <DraftResults courseId={courseId} userId={userId} text={draftText}
          onResume={onResume} onDismiss={onDismiss} /> :
        showSaved ? <SavedAnswerResults courseId={courseId} userId={userId} now={now} saved={saved}
          keepDraft={keepDraft} canJump={canJump} onJump={onJump} text={answerText} onDismiss={onDismiss} /> : <>
          {onFind && <button type="button" onClick={() => { onDismiss(); requestAnimationFrame(() => onFind(text.trim())); }}
            className="mx-5 min-h-10 shrink-0 cursor-pointer truncate text-left text-[13px] font-semibold text-accent-ink hover:underline">
            Find {text.trim() ? `“${text.trim()}”` : "text"} in this chat
          </button>}
          <div className="mx-5 my-1 flex shrink-0 items-center justify-between gap-2 text-xs text-ink2">
            <span role="status">
              {progress === "loading" ? "Loading…" : progress === "failed" ? "Couldn’t load all your chats. " :
                `${matches.length} ${matches.length === 1 ? "chat" : "chats"}${searching ? " in this course" : ""}`}
              {progress === "failed" && <button type="button" className="font-medium text-accent-ink underline"
                onClick={() => { setProgress("loading"); setVersion((v) => v + 1); }}>Try again</button>}
            </span>
            <select aria-label="Filter chats" className="min-h-10 max-w-[54%] cursor-pointer rounded-md bg-transparent px-1 font-medium hover:bg-rail"
              value={filter} onChange={(e) => { setFilter(e.target.value); restartList(); }}>
              <option value="">All dates</option>
              <option value="pinned">Pinned</option>
              <option value="today">Today</option>
              <option value="week">Last 7 days</option>
              <option value="month">Last 30 days</option>
              <optgroup label="By month">{months.map((month) => <option key={month}>{month}</option>)}</optgroup>
            </select>
          </div>
          {pinError && <p role="alert" className="m-0 px-5 pb-2 text-xs text-amber">Couldn’t update pins. Check this browser’s storage and try again.</p>}
          {keepDraft && matches.some((row) => row.id !== current) &&
            <p className="m-0 px-5 pb-2 text-xs text-ink2">Other chats open in a new tab to keep your draft here.</p>}
          {progress === "ready" && !matches.length && !(searching && rows.length) && <p className="m-0 px-5 pb-5 text-sm text-ink2">
            {!rows.length ? "Your first chat will appear here after Polya replies." :
              filter === "pinned" && !text.trim() ? "Pin a chat to find it here in this browser." :
              !text.trim() ? "No chats in this period. Choose a different date." :
              "No matching titles. Try a longer search or a different filter."}
          </p>}
          <ul ref={list} className="m-0 min-h-16 list-none overflow-y-auto overscroll-contain px-2 pb-3 empty:hidden">
            {matches.slice(0, visible).map((row, index) => (
              <li key={row.id}>
                {(!index || group(row) !== group(matches[index - 1])) &&
                  <h3 className="m-0 px-3 py-1.5 text-[12px] font-semibold text-ink2">{group(row)}</h3>}
                <div className={`flex items-center rounded-lg ${row.id === current ? "bg-accent-soft" : "hover:bg-rail focus-within:bg-rail"}`}>
                  <Link prefetch={false} aria-current={row.id === current ? "page" : undefined}
                    href={`/app/courses/${courseId}?c=${row.id}`}
                    target={keepDraft && row.id !== current ? "_blank" : undefined}
                    rel={keepDraft && row.id !== current ? "noopener noreferrer" : undefined}
                    onClick={(event) => { if (row.id === current) event.preventDefault(); onDismiss(); }}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg py-2 pl-3 sm:flex-row sm:items-baseline sm:gap-3">
                    <span className="min-w-0 flex-1 text-sm leading-5 font-medium break-words">{row.title}</span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-ink2">
                      {row.id === current ? "Current" : pins.has(row.id) ? row.pinDate : row.when}
                      {keepDraft && row.id !== current && <><ExternalLink size={12} aria-hidden /><span className="sr-only">Opens in a new tab</span></>}
                    </span>
                  </Link>
                  <button type="button" className="mx-0.5 flex size-11 shrink-0 items-center justify-center rounded-lg text-ink3 hover:bg-line aria-pressed:text-accent-ink"
                    title={pins.has(row.id) ? "Unpin chat" : "Pin in this browser"}
                    aria-pressed={pins.has(row.id)} aria-label={`Pin ${row.title}`}
                    onClick={(e) => pin(row.id, !pins.has(row.id), e.currentTarget)}>
                    <Pin size={15} fill={pins.has(row.id) ? "currentColor" : "none"} aria-hidden />
                  </button>
                </div>
              </li>
            ))}
            {matches.length > visible && <li>
              <button type="button" className="button-secondary my-2 min-h-10 w-full rounded-lg"
                onClick={() => {
                  setVisible(visible + PAGE_SIZE);
                  requestAnimationFrame(() => list.current?.children[visible]?.querySelector("a")?.focus());
                }}>Show more chats</button>
            </li>}
            {searching && <li><MessageResults userId={userId} query={text.trim()} now={now}
              keepDraft={keepDraft} canJump={canJump} onJump={onJump} onDismiss={onDismiss} /></li>}
          </ul>
          {rows.length > 0 && <p className="mx-5 my-0 flex shrink-0 flex-wrap items-center gap-x-1.5 border-t border-line-soft text-[12.5px] text-ink2">
            How I used Polya:
            {[...(current ? [["This chat", `?c=${current}`]] : []), ["Whole course", ""]].map(([label, query]) => (
              <Link key={label} prefetch={false} href={`/app/courses/${courseId}/usage${query}`}
                target={keepDraft ? "_blank" : undefined} rel={keepDraft ? "noopener noreferrer" : undefined}
                className="inline-flex min-h-10 items-center font-semibold text-accent-ink hover:underline">
                {label}{keepDraft && <span className="sr-only">, opens in a new tab</span>}
              </Link>
            ))}
          </p>}
        </>}
      </div>
    </dialog>
  );
}
