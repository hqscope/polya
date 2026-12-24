// Optional pacing for quick practice only. The clock has no submission
// authority. Measure elapsed time instead of counting browser callbacks.
export const PRACTICE_MINUTES = [5, 10, 15, 30] as const;
export type PracticeMinutes = typeof PRACTICE_MINUTES[number];

interface Clock {
  left: number;
  runningSince: number | null;
}

interface Action {
  type: "tick" | "pause" | "resume" | "extend";
  now: number;
}

export function startClock(minutes: PracticeMinutes, now: number): Clock {
  return { left: minutes * 60_000, runningSince: now };
}

export function practiceClock(clock: Clock, { type, now }: Action): Clock {
  if (clock.left === 0) return type === "extend" ? startClock(5, now) : clock;
  if (clock.runningSince === null) return type === "resume" ? { ...clock, runningSince: now } : clock;
  const elapsed = Math.max(0, now - clock.runningSince);
  const left = Math.max(0, clock.left - elapsed);
  if (!left || type === "pause") return { left, runningSince: null };
  return elapsed > 0 ? { left, runningSince: now } : clock;
}

export function timeLeft(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
