const last = new Map<string, Promise<unknown>>();

/** Runs tasks that share a key one at a time, in the order they were added. A failed one doesn't stop the next. */
export function inOrder<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (last.get(key) ?? Promise.resolve()).then(task, task);
  last.set(key, run);
  return run;
}

const sending = new Map<string, { waiting: number; saved: boolean }>();

/** Shows a tick at once, then saves it. If its last save fails, the task goes back to what is saved. */
export async function saveTick({ list, task, done, show, save }: {
  list: string;
  task: string;
  done: boolean;
  show: (done: boolean) => void;
  save: () => Promise<unknown>;
}): Promise<void> {
  const state = sending.get(task) ?? { waiting: 0, saved: !done };
  sending.set(task, state);
  state.waiting += 1;
  show(done);
  try {
    await inOrder(list, save);
    state.saved = done;
  } catch (error) {
    if (state.waiting === 1) show(state.saved);
    throw error;
  } finally {
    state.waiting -= 1;
    if (state.waiting === 0) sending.delete(task);
  }
}
