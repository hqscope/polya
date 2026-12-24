"use client";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { changeSavedAnswer, savedAnswerIds, savedAnswersKey, SAVED_ANSWER_LIMIT } from "@/lib/saved-answers";

const updated = "polya-saved-answers";
const unavailable = "Couldn’t update saved answers. Check this browser’s storage and try again.";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(updated, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(updated, notify);
  };
}

function snapshot(key: string | null) {
  try {
    return key ? window.localStorage.getItem(key) : undefined;
  } catch {
    return undefined;
  }
}

export function useSavedAnswers(userId: string, courseId: string) {
  const key = savedAnswersKey(userId, courseId);
  const raw = useSyncExternalStore(subscribe, () => snapshot(key), () => null);
  const ids = useMemo(() => savedAnswerIds(raw ?? null), [raw]);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);

  const change = useCallback((id: string, save: boolean) => {
    try {
      const result = changeSavedAnswer(window.localStorage, key, id, save);
      if (result === "ok") {
        setError(null);
        window.dispatchEvent(new Event(updated));
        return;
      }
      if (result === "full") {
        setError({ id, message: `You’ve saved ${SAVED_ANSWER_LIMIT} answers in this course. Remove one in History to make room.` });
        return;
      }
    } catch { /* The browser may block access to localStorage itself. */ }
    setError({ id, message: unavailable });
  }, [key]);

  return { ids, change, error, unavailable: raw === undefined };
}

export type SavedAnswers = ReturnType<typeof useSavedAnswers>;
