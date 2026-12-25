// Cross-invocation retry backoff for transient import failures, written to
// polya_sources.next_attempt_at (the claim RPCs skip gated rows). Stretches to
// ~45h total so retries survive a *daily* quota reset, instead of burning every
// attempt inside the 2-minute claim lease. Pure module (no Deno globals) so
// Node's test runner covers it directly.

export const TRANSIENT_BACKOFF_MS: readonly number[] = [
  2 * 60_000, // attempt 1 → wait 2m
  10 * 60_000, // 10m
  30 * 60_000, // 30m
  2 * 3_600_000, // 2h
  6 * 3_600_000, // 6h
  12 * 3_600_000, // 12h
  24 * 3_600_000, // 24h
];

export interface TransientHint {
  retryAfterMs?: number | null;
  daily?: boolean;
}

// Provider hints only ever *raise* the wait: an explicit Retry-After is a
// floor, and a per-day quota violation waits at least 4h regardless of how
// early in the schedule it happens.
export function transientBackoffMs(attempts: number, hint?: TransientHint): number {
  const index = Math.min(Math.max(attempts - 1, 0), TRANSIENT_BACKOFF_MS.length - 1);
  let ms = TRANSIENT_BACKOFF_MS[index]!;
  if (hint?.retryAfterMs != null) ms = Math.max(ms, hint.retryAfterMs);
  if (hint?.daily) ms = Math.max(ms, 4 * 3_600_000);
  return ms;
}

/** Sooner than this, a file counts as being worked on: the worker stays up for it. */
export const LONG_WAIT_MS = 5 * 60_000;

/** True while an unfinished file is held back for a while (a daily limit, or a long retry wait). */
export function isWaiting(row: { status: string; next_attempt_at: string | null }, now: number): boolean {
  return ["queued", "fetching", "parsing", "embedding"].includes(row.status) &&
    row.next_attempt_at !== null && Date.parse(row.next_attempt_at) - now >= LONG_WAIT_MS;
}
