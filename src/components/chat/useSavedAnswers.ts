"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { changeSavedAnswer, savedAnswerIds, savedAnswersKey, SAVED_ANSWER_LIMIT, syncSavedAnswers } from "@/lib/saved-answers";
import { storageSubscriber } from "@/lib/storage-events";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

const updated = "polya-saved-answers";
const unavailable = "Couldn’t update saved answers. Check this browser’s storage and try again.";

const subscribe = storageSubscriber(updated);

function snapshot(key: string | null) {
  try {
    return key ? savedAnswerIds(window.localStorage, key).join() : undefined;
  } catch {
    return undefined;
  }
}

export function useSavedAnswers(userId: string, courseId: string) {
  const key = savedAnswersKey(userId, courseId);
  const list = useSyncExternalStore(subscribe, () => snapshot(key), () => "");
  const ids = useMemo(() => list ? list.split(",") : [], [list]);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [account, setAccount] = useState<"loading" | "ready" | "failed">("loading");

  const refresh = useCallback(async () => {
    if (!key) return;
    try {
      // One tab at a time, so an older list can't replace a newer one.
      await navigator.locks.request(key, () => syncSavedAnswers(createBrowserSupabaseClient(), window.localStorage, { userId, courseId }));
      setAccount("ready");
    } catch {
      setAccount("failed");
    }
    window.dispatchEvent(new Event(updated));
  }, [key, userId, courseId]);

  useEffect(() => {
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    visible();
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("online", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  const change = useCallback((id: string, save: boolean) => {
    try {
      const result = changeSavedAnswer(window.localStorage, key, id, save);
      if (result === "ok") {
        setError(null);
        window.dispatchEvent(new Event(updated));
        void refresh();
        return;
      }
      if (result === "full") {
        setError({ id, message: `You can keep up to ${SAVED_ANSWER_LIMIT} saved answers in this course. Remove some in History to make room.` });
        return;
      }
    } catch { /* The browser may block access to localStorage itself. */ }
    setError({ id, message: unavailable });
  }, [key, refresh]);

  return { ids, change, error, account, refresh, unavailable: list === undefined };
}

export type SavedAnswers = ReturnType<typeof useSavedAnswers>;
