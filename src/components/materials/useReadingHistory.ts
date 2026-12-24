"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { changeHistory, readHistory, readingKey, type ReadingAction, type ReadingHistory } from "@/lib/reading-history";

const updated = "polya-reading-history";
function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(updated, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(updated, notify);
  };
}

function snapshot(key: string | null) {
  try { return key ? window.localStorage.getItem(key) : null; } catch { return null; }
}

// The library remounts on account or course change. Private browsing and
// storage quota errors leave the reader usable for the life of this page.
export function useReadingHistory(userId: string, courseId: string) {
  const key = readingKey(userId, courseId);
  const raw = useSyncExternalStore(subscribe, () => snapshot(key), () => null);
  const [temporary, setTemporary] = useState<ReadingHistory | null>(null);
  const memory = useRef<ReadingHistory | null>(null);
  const history = useMemo(() => temporary ?? readHistory(raw), [temporary, raw]);

  const update = useCallback((action: ReadingAction) => {
    // Merge edits with the latest changes in other tabs.
    const current = memory.current ?? readHistory(snapshot(key));
    const next = changeHistory(current, action, Date.now());
    if (current === next) return;
    if (key) {
      try {
        if (next.bookmarks.length || next.positions.length) window.localStorage.setItem(key, JSON.stringify(next));
        else window.localStorage.removeItem(key);
        memory.current = null;
        setTemporary(null);
        window.dispatchEvent(new Event(updated));
        return;
      } catch { /* Fall back to page-only bookmarks. */ }
    }
    memory.current = next;
    setTemporary(next);
  }, [key]);

  return { history, update, temporary: temporary !== null };
}
