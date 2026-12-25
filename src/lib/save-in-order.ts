// Saves that can't overtake each other: each waits for the one before it, and
// one that has been replaced by a newer save while waiting is dropped.
//
// Pure and dependency-free so `tests/` can import it under Node's test runner.

export interface OrderedSaves<T> {
  /** Resolves to whether it saved, or to null when a newer save has replaced it. */
  save: (value: T) => Promise<boolean | null>;
  /** The last value that saved. */
  saved: () => T;
}

/** `write` answers true when it saved; `initial` is what's stored already. */
export function saveInOrder<T>(initial: T, write: (value: T) => Promise<boolean>): OrderedSaves<T> {
  let stored = initial;
  let newest = 0;
  let last: Promise<unknown> = Promise.resolve();
  const save = (value: T) => {
    const turn = ++newest;
    const run = last.then(async () => {
      if (turn !== newest) return null;
      const ok = await write(value).catch(() => false);
      if (ok) stored = value;
      return turn === newest ? ok : null;
    });
    last = run;
    return run;
  };
  return { save, saved: () => stored };
}
