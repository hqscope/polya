// Prompt caching for the chat history polya-tutor and polya-coach resend
// every turn. Pure module (no Deno globals) so Node's test runner covers it.
//
// The cache is a prefix match: a breakpoint on the last history message lets
// the next turn read everything up to it, but only if the history before it is
// byte-identical. A window that drops the oldest row every turn changes its
// first message every turn and never hits, so the window's start moves in
// steps of HISTORY_WINDOW_STEP rows instead: between steps the history only
// grows at the end, and each step costs one cache write.

export const HISTORY_WINDOW_STEP = 6;

/** Index (oldest first) of the first of `total` stored rows to send, so that
 * `turns` to `turns + step - 1` rows go out. */
export function historyWindowStart(total: number, turns: number, step = HISTORY_WINDOW_STEP): number {
  if (!Number.isFinite(total) || total <= turns) return 0;
  return Math.floor((total - turns) / step) * step;
}

/** How many of the newest rows to send out of `total`. */
export function historyWindowSize(total: number, turns: number, step = HISTORY_WINDOW_STEP): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return total - historyWindowStart(total, turns, step);
}

/** How many rows to ask the database for: the most the window can hold. */
export function historyFetchLimit(turns: number, step = HISTORY_WINDOW_STEP): number {
  return turns + step - 1;
}

export interface HistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export type CachedHistoryMessage =
  | HistoryMessage
  | { role: "user" | "assistant"; content: [{ type: "text"; text: string; cache_control: { type: "ephemeral" } }] };

/** The history with a cache breakpoint on its last message (as a text block).
 * Unchanged when empty or when the last message has no text to mark. */
export function withHistoryBreakpoint(history: readonly HistoryMessage[]): CachedHistoryMessage[] {
  const out: CachedHistoryMessage[] = [...history];
  const last = history[history.length - 1];
  if (!last || !last.content) return out;
  out[out.length - 1] = {
    role: last.role,
    content: [{ type: "text", text: last.content, cache_control: { type: "ephemeral" } }],
  };
  return out;
}

/** cache_control markers in a request body (tools, system, messages). The API allows 4. */
export function countCacheBreakpoints(body: { tools?: unknown; system?: unknown; messages?: unknown }): number {
  let count = 0;
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (typeof value === "object" && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        if (key === "cache_control") count++;
        else visit(inner);
      }
    }
  };
  visit(body.tools);
  visit(body.system);
  visit(body.messages);
  return count;
}
