"use client";

import { useSyncExternalStore } from "react";

import { localToday } from "@/lib/local-date";

function onNewDay(check: () => void) {
  const timer = setInterval(check, 60_000);
  document.addEventListener("visibilitychange", check);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
  };
}

/** The student's calendar date, kept current past midnight. Null in the server render, which can't know it. */
export function useToday(): string | null {
  return useSyncExternalStore(onNewDay, () => localToday(), () => null);
}
