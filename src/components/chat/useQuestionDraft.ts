"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  DRAFT_STORAGE, draftRestriction, leaveReadingDraft, readDraft, retryDraft, saveDraft, type ReadingDraftChoice,
} from "@/lib/question-draft";

export type DraftNotice = NonNullable<ReturnType<typeof draftRestriction>> |
  "unavailable" | "retry_failed" | "saved" | "missing_reading";

function unsaved(text: string, key: string | null): DraftNotice | null {
  if (!text.trim()) return null;
  return draftRestriction(text) ?? (key ? "unavailable" : "missing_reading");
}

function subscribe(notify: () => void) {
  const listen = (event: StorageEvent) => {
    if (!event.key || event.key === DRAFT_STORAGE) notify();
  };
  window.addEventListener("storage", listen);
  return () => window.removeEventListener("storage", listen);
}

const noStoredDraft = () => null;

/** The box a question is typed in. A slow phone shows it before the page can hear typing,
 * so text already in it is adopted before a saved draft is restored. */
export function useQuestionBox(change: (text: string) => void) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const attached = useRef(false);
  const attachInput = useCallback((box: HTMLTextAreaElement | null) => {
    inputRef.current = box;
    if (!box || attached.current) return;
    attached.current = true;
    if (box.value !== box.defaultValue) change(box.value);
  }, [change]);
  return { inputRef, attachInput };
}

/** A course, practice link or passage starts its own draft. The first successful
 * reply gives it a conversation ID. Move any follow-up typed mid-stream too. */
export function useQuestionDraft(owner: string, initialKey: string | null, initialText: string) {
  const key = useRef(initialKey);
  const latest = useRef<string | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [notice, setNotice] = useState<DraftNotice | null>(null);
  useEffect(() => {
    if (notice !== "saved") return;
    const timer = window.setTimeout(() => setNotice((status) => status === "saved" ? null : status), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const restored = useSyncExternalStore(subscribe,
    () => edit === null && initialKey ? readDraft(owner, initialKey) : null,
    noStoredDraft,
  );
  const value = edit ?? restored ?? initialText;

  const change = useCallback((text: string) => {
    latest.current = text;
    setEdit(text);
    const saved = key.current && saveDraft(owner, key.current, text);
    setNotice(saved ? null : unsaved(text, key.current));
  }, [owner]);

  function retrySaving() {
    if (!key.current || !latest.current || (notice !== "unavailable" && notice !== "retry_failed")) return;
    setNotice(retryDraft(owner, key.current, latest.current) ? "saved" : "retry_failed");
  }

  const consume = useCallback((sent: string) => {
    // A retry can be for a different message from the one now in the box.
    if ((latest.current ?? value).trim() === sent) change("");
  }, [change, value]);

  const returnIfEmpty = useCallback((text: string) => {
    if (!(latest.current ?? value).trim()) change(text);
  }, [change, value]);

  const move = useCallback((target: string) => {
    if (key.current === target) return;
    const next = latest.current ?? value;
    if (key.current) saveDraft(owner, key.current, "");
    key.current = target;
    // An untouched new prompt must not erase a draft in the destination.
    const destination = readDraft(owner, target);
    if (next.trim()) change(next);
    else {
      latest.current = destination ?? "";
      setEdit(latest.current);
      setNotice(null);
    }
  }, [owner, change, value]);

  const startFresh = useCallback((target: string) => {
    key.current = target;
    latest.current = null;
    setEdit(null);
    setNotice(null);
  }, []);

  // Check on the click, including changes to the expiry or storage permissions
  // since the last render. A pristine exercise seed can be recreated on return.
  function resumeStatus(target: string) {
    if (key.current === target) return "current";
    const text = latest.current ?? value;
    if (!text.trim() || (latest.current === null && restored === null && text === initialText)) return "ready";
    return key.current && readDraft(owner, key.current) === text ? "ready" : "unsaved";
  }

  const pristine = edit === null && restored === null;
  function removeReading(choice?: ReadingDraftChoice) {
    const text = latest.current ?? (pristine ? "" : value);
    const result = leaveReadingDraft(owner, key.current, text, choice);
    if (result.kind === "open") {
      key.current = result.key;
      latest.current = result.text;
      setEdit(result.text);
      setNotice(readDraft(owner, result.key) === result.text ? null : unsaved(result.text, result.key));
    }
    return result;
  }
  return { value, pristine, restored: restored !== null, change, consume, returnIfEmpty, move, startFresh,
    resumeStatus, removeReading, notice, retrySaving };
}
