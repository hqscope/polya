"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { DRAFT_STORAGE, leaveReadingDraft, readDraft, saveDraft, type ReadingDraftChoice } from "@/lib/question-draft";

function subscribe(notify: () => void) {
  const listen = (event: StorageEvent) => {
    if (!event.key || event.key === DRAFT_STORAGE) notify();
  };
  window.addEventListener("storage", listen);
  return () => window.removeEventListener("storage", listen);
}

const noStoredDraft = () => null;

/** A course, practice link or passage starts its own draft. The first successful
 * reply gives it a conversation ID. Move any follow-up typed mid-stream too. */
export function useQuestionDraft(owner: string, initialKey: string | null, initialText: string) {
  const key = useRef(initialKey);
  const latest = useRef<string | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const restored = useSyncExternalStore(subscribe,
    () => edit === null && initialKey ? readDraft(owner, initialKey) : null,
    noStoredDraft,
  );
  const value = edit ?? restored ?? initialText;

  const change = useCallback((text: string) => {
    latest.current = text;
    setEdit(text);
    if (key.current) saveDraft(owner, key.current, text);
  }, [owner]);

  const consume = useCallback((sent: string) => {
    // A retry can be for a different message from the one now in the box.
    if ((latest.current ?? value).trim() === sent) change("");
  }, [change, value]);

  const returnIfEmpty = useCallback((text: string) => {
    if (!(latest.current ?? value).trim()) change(text);
  }, [change, value]);

  const move = useCallback((target: string, text?: string) => {
    if (key.current === target) return;
    const next = text ?? latest.current ?? value;
    if (key.current) saveDraft(owner, key.current, "");
    key.current = target;
    // An untouched new prompt must not erase a draft in the destination.
    const destination = readDraft(owner, target);
    if (next.trim()) change(next);
    else {
      latest.current = destination ?? "";
      setEdit(latest.current);
    }
  }, [owner, change, value]);

  const startFresh = useCallback((target: string) => {
    key.current = target;
    latest.current = null;
    setEdit(null);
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
    }
    return result;
  }
  return { value, pristine, restored: restored !== null, change, consume, returnIfEmpty, move, startFresh, resumeStatus, removeReading };
}
