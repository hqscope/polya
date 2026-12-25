// A dropped connection doesn't stop Polya: the answer is still finished and saved with its question.
// So a cut-off turn looks for that answer before anything is asked again.

export interface SavedReply {
  id: string;
  role: string;
  content: string;
  sources: unknown;
  blocks: unknown;
  meta: unknown;
}

const LOOK_EVERY_MS = 2_000;
/** How long an answer can still be on its way after the connection drops. */
export const FINISHING_MS = 60_000;

/** The reply saved for this turn, from a thread's newest two messages. */
export function replyTo(newest: readonly SavedReply[], asked: string | null, known: ReadonlySet<string>): SavedReply | null {
  const [reply, question] = newest;
  if (reply?.role !== "assistant" || question?.role !== "user" || known.has(reply.id)) return null;
  return asked === null || question.content === asked ? reply : null;
}

/** Looks at least once, then again until the reply is there, time is up or the student stops it. */
export async function findSavedReply({ look, asked, known, forMs, signal, wait = pause, now = Date.now }: {
  /** The thread's newest two messages, newest first. */
  look: () => Promise<readonly SavedReply[]>;
  /** What the student sent, or null when the turn wasn't a message. */
  asked: string | null;
  /** Replies already on the page. */
  known: ReadonlySet<string>;
  forMs: number;
  signal: AbortSignal;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}): Promise<SavedReply | null> {
  const end = now() + forMs;
  while (!signal.aborted) {
    // Still offline reads as not there yet.
    const reply = await look().then((rows) => replyTo(rows, asked, known), () => null);
    if (reply) return reply;
    if (now() + LOOK_EVERY_MS > end) return null;
    await wait(LOOK_EVERY_MS, signal);
  }
  return null;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}
