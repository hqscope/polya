/** Waits before the second and third try. */
const RETRY_WAITS_MS = [1000, 4000];

/**
 * Sends one text, trying again when the provider says the failure is safe to repeat. Its client is
 * set up to do this itself, but that retry never runs: it looks for the flag before it's there.
 */
export async function sendWithRetry(
  send: () => Promise<unknown>,
  wait = (ms: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  for (const ms of RETRY_WAITS_MS) {
    try {
      await send();
      return;
    } catch (error) {
      if ((error as { retryable?: unknown } | null)?.retryable !== true) throw error;
      await wait(ms);
    }
  }
  await send();
}
