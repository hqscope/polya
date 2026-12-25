// Whether a conversation keeps scrolling to the newest text while an answer
// streams in. Pure so `tests/` can import it under Node's test runner.

type Pane = Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">;

const NEAR_BOTTOM_PX = 120;

/** Any scroll up stops following; coming back near the bottom starts it again. */
export function keepsFollowing(pane: Pane, lastTop: number, following: boolean): boolean {
  const gap = pane.scrollHeight - pane.scrollTop - pane.clientHeight;
  // Right at the bottom, even if shorter content moved the pane up to get there.
  if (gap < 2) return true;
  if (pane.scrollTop < lastTop) return false;
  return following || gap < NEAR_BOTTOM_PX;
}

const REPLY_MARGIN_PX = 16;

/**
 * Where to scroll as a reply arrives: down to the newest text, but no further
 * than the reply's first line (`replyTop`, within the pane's content), so a
 * long one can be read from its start. Never moves the reader back up.
 */
export function followTop(pane: Pane, replyTop: number | null): number {
  const end = pane.scrollHeight - pane.clientHeight;
  const to = replyTop === null ? end : Math.min(end, replyTop - REPLY_MARGIN_PX);
  return Math.max(to, pane.scrollTop);
}

/** Keeps up with a conversation: to its end, or holding at the start of the reply that's arriving. */
export function follow(pane: HTMLElement | null, holdAtReply: boolean) {
  if (!pane) return;
  const last = holdAtReply ? [...pane.querySelectorAll("[data-chat-message]")].at(-1) : undefined;
  // Until the reply is a message of its own, it's drawn right after the student's.
  const reply = last?.getAttribute("data-chat-message") === "assistant" ? last : last?.nextElementSibling;
  const top = reply ? reply.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop : null;
  pane.scrollTo({ top: followTop(pane, top) });
}
