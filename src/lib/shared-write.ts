import { pickNext, type ProgressAttempt, type ProgressQuestion, type ProgressTopic } from "../../supabase/functions/_shared/study-progress.ts";

/** What's happening to the question being written, as the server reports it. */
export type WriteStage = "reading" | "writing" | "checking";

export interface WriteListener<Question> {
  onStage: (stage: WriteStage) => void;
  onQuestion: (question: Question) => void;
  /** False once the student has left practice. */
  wanted: () => boolean;
}

/**
 * One write at a time for each key. Leaving practice and coming back, or
 * reaching the end of the questions while more are being written, joins the
 * write that's already running instead of paying for another.
 */
export function shareWrites<Question>() {
  const runs = new Map<string, { stage: WriteStage; listeners: Set<WriteListener<Question>>; done: Promise<void> }>();
  return (key: string, listener: WriteListener<Question>, write: (to: WriteListener<Question>) => Promise<void>): Promise<void> => {
    const running = runs.get(key);
    if (running) {
      running.listeners.add(listener);
      listener.onStage(running.stage);
      return running.done;
    }
    const listeners = new Set([listener]);
    const run = { stage: "reading" as WriteStage, listeners, done: Promise.resolve() };
    runs.set(key, run);
    run.done = write({
      onStage: (stage) => {
        run.stage = stage;
        for (const each of listeners) each.onStage(stage);
      },
      onQuestion: (question) => {
        for (const each of listeners) each.onQuestion(question);
      },
      wanted: () => [...listeners].some((each) => each.wanted()),
    }).finally(() => runs.delete(key));
    return run.done;
  };
}

/** A write this browser started, so another tab, or this one after a reload, can wait for it. */
export interface WriteMark {
  startedAt: number;
  done: boolean;
}

/** The longest the server works on one set. */
const WRITE_MS = 140_000;
const LOOK_EVERY_MS = 4_000;

/**
 * What a write already started for the same topic has saved, waiting for it
 * while it runs. Empty when there's none, or it saved nothing.
 */
export async function questionsUnderWay<Question>({ mark, look, now = Date.now, sleep = pause }: {
  mark: () => WriteMark | null;
  look: (since: number) => Promise<Question[]>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<Question[]> {
  const first = mark();
  if (!first) return [];
  const recent = () => now() - first.startedAt < WRITE_MS;
  while (recent()) {
    const current = mark();
    const running = current?.startedAt === first.startedAt && !current.done;
    const found = await look(first.startedAt);
    if (found.length > 0 || !running) return found;
    await sleep(LOOK_EVERY_MS);
  }
  return [];
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** How many questions one write asks for. */
const SET = 2;

/**
 * The topic to write for while the student works on the last question ready.
 * Only once they've gone past a first set, and at most one set for each two
 * answers, so stopping early or skipping never pays for questions ahead.
 */
export function writeAhead({ currentId, answered, skip, ...rest }: {
  topics: readonly ProgressTopic[];
  questions: readonly ProgressQuestion[];
  attempts: readonly ProgressAttempt[];
  now: number;
  topicId: string | null;
  skip: ReadonlySet<string>;
  /** The question they're working on; null once it's answered. */
  currentId: string | null;
  /** Answers since the last write ahead. */
  answered: number;
}): string | null {
  if (!currentId || answered < SET) return null;
  const next = pickNext({ ...rest, skip: new Set([...skip, currentId]) });
  return next.kind === "write" ? next.topicId : null;
}
