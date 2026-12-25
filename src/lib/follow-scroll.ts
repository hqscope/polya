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
