// Assignment plans: a few dated steps a student agreed on by text, and the plan texts the loop
// sends on a step's day. Pure: no I/O and no clock reads (test/plans.test.ts). plans-db.ts stores
// the plans, plans-runner.ts runs the pass inside the check-in loop, and the agent writes the
// actual text (instructions/check-ins.md, "[polya plan]").
//
// A step is something the student does ("outline problem 2", "check units on the lab"), never the
// work itself. Rules for the text, each decided in the student's own time zone:
//   - only on a day that has an unfinished step, from 9 AM until 9 PM and outside quiet hours
//   - at most one plan text per student per local day, the plan whose assignment is due first
//   - never after the assignment's due time, and never once the student marked it done
// Each text is claimed in polya_imessage_reminders under plan:<plan id>:<date> (kind plan_step),
// so moving a step to another day starts fresh. Until the database accepts plan_step
// (20261115003953_polya_imessage_assignment_plans.sql) a claim throws PlanKindUnavailableError
// and the pass sends nothing.
import { inQuietHours, resolveTimeZone, type CheckInLink } from "./check-ins.ts";
import { describeDue } from "./dates.ts";
import { daysUntilExam, describeExamDate, localDate, localHour, type SentReminder } from "./exams.ts";

export const PLAN_KIND = "plan_step";
export const PLAN_PREFIX = "[polya plan]";

export const PLAN_RULES = {
  maxSteps: 8,
  maxStepLength: 140,
  /** Plan texts go out from this local hour... */
  fromHour: 9,
  /** ...until (not including) this one. */
  untilHour: 21,
  maxPerLocalDay: 1,
} as const;

/** Thrown by a claim when the database doesn't accept plan_step yet (its check constraint, 23514). */
export class PlanKindUnavailableError extends Error {
  constructor() {
    super("The database doesn't accept plan texts yet");
    this.name = "PlanKindUnavailableError";
  }
}

export interface PlanStep {
  readonly title: string;
  /** Local calendar date, YYYY-MM-DD. */
  readonly date: string;
  readonly done: boolean;
}

/** One polya_imessage_assignment_plans row. */
export interface AssignmentPlan {
  readonly planId: string;
  readonly userId: string;
  /** The assignment's primary reminder key (canvas:... or gs:...). */
  readonly itemKey: string;
  /** Every key the assignment is known by, primary first. */
  readonly itemKeys: readonly string[];
  readonly assignmentTitle: string;
  readonly courseName: string | null;
  /** ISO timestamp, or null when the assignment has no due date. */
  readonly dueAt: string | null;
  readonly steps: readonly PlanStep[];
}

export interface StepInput {
  readonly title: string;
  readonly date: string;
}

export type CleanStepsResult =
  | { readonly ok: true; readonly steps: PlanStep[] }
  | { readonly ok: false; readonly reason: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLAN_KEY = /^plan:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}$/i;

export function planItemKey(planId: string, date: string): string {
  return `plan:${planId}:${date}`;
}

export function isPlanItemKey(value: string): boolean {
  return PLAN_KEY.test(value);
}

/** A real calendar date in YYYY-MM-DD form. */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** One line, no control characters, capped. Step titles come from the model and the student. */
export function cleanText(value: string, max: number = PLAN_RULES.maxStepLength): string {
  const flat = value.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/\s+/gu, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function sameTitle(a: string, b: string): boolean {
  return cleanText(a).toLowerCase() === cleanText(b).toLowerCase();
}

/**
 * Checks and tidies the steps for a plan: each needs words and a real date from `today` up to the
 * due date (when there is one). Steps are ordered by date, keeping the given order within a day.
 * A step whose title matches an earlier version's step keeps that step's done flag, so editing a
 * plan doesn't undo progress.
 */
export function cleanSteps(
  input: readonly StepInput[],
  previous: readonly PlanStep[],
  today: string,
  dueDate: string | null,
): CleanStepsResult {
  if (input.length > PLAN_RULES.maxSteps) {
    return { ok: false, reason: `A plan can have at most ${PLAN_RULES.maxSteps} steps. Combine some.` };
  }
  const steps: PlanStep[] = [];
  for (const [index, raw] of input.entries()) {
    const title = cleanText(raw.title);
    const date = raw.date.trim();
    if (!title) return { ok: false, reason: `Step ${index + 1} has no words.` };
    if (!isIsoDate(date)) return { ok: false, reason: `Step ${index + 1} needs a date as YYYY-MM-DD.` };
    if (date < today) return { ok: false, reason: `Step ${index + 1} is dated before today (${today}).` };
    if (dueDate && date > dueDate) {
      return { ok: false, reason: `Step ${index + 1} is dated after the due date (${dueDate}).` };
    }
    const done = previous.some((step) => step.done && sameTitle(step.title, title));
    steps.push({ title, date, done });
  }
  return { ok: true, steps: orderSteps(steps) };
}

/** Steps by date; the sort is stable, so same-day steps keep their order. */
export function orderSteps(steps: readonly PlanStep[]): PlanStep[] {
  return [...steps].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Applies one change to step `number` (1-based): mark it done or not, or move it to another day.
 * The same date checks as cleanSteps apply to a move.
 */
export function updateStep(
  steps: readonly PlanStep[],
  number: number,
  change: { readonly done?: boolean | undefined; readonly date?: string | undefined },
  today: string,
  dueDate: string | null,
): CleanStepsResult {
  const index = number - 1;
  const step = steps[index];
  if (!Number.isInteger(number) || !step) return { ok: false, reason: `There's no step ${number}. The plan has ${steps.length}.` };
  let date = step.date;
  if (change.date !== undefined) {
    date = change.date.trim();
    if (!isIsoDate(date)) return { ok: false, reason: "Use a date as YYYY-MM-DD." };
    if (date < today) return { ok: false, reason: `That date is before today (${today}).` };
    if (dueDate && date > dueDate) return { ok: false, reason: `That date is after the due date (${dueDate}).` };
  }
  const next = steps.map((s, i) => (i === index ? { ...s, date, done: change.done ?? s.done } : s));
  return { ok: true, steps: orderSteps(next) };
}

/** True once the assignment's due time has passed. */
export function isPastDue(plan: Pick<AssignmentPlan, "dueAt">, now: Date): boolean {
  if (!plan.dueAt) return false;
  const due = Date.parse(plan.dueAt);
  return Number.isFinite(due) && due <= now.getTime();
}

/**
 * The plan text to send this student now, or null. `plans` are the student's plans that aren't
 * marked done (plans-db.ts filters those). `sent` is the student's reminder rows: every row for
 * these plans' keys plus everything from the last 26 hours, so the dedupe and the daily cap see
 * what they need.
 */
export function selectPlanReminder(input: {
  readonly link: CheckInLink;
  readonly plans: readonly AssignmentPlan[];
  readonly sent: readonly SentReminder[];
  readonly now: Date;
}): { readonly planId: string; readonly date: string; readonly itemKey: string } | null {
  const { link, plans, sent, now } = input;
  if (!link.checkInsEnabled || !link.threadId || !Number.isFinite(now.getTime())) return null;
  if (inQuietHours(link, now)) return null;
  const zone = resolveTimeZone(link.timezone);
  const hour = localHour(now, zone);
  if (hour < PLAN_RULES.fromHour || hour >= PLAN_RULES.untilHour) return null;
  const today = localDate(now, zone);

  const planSends = sent.filter((row) => isPlanItemKey(row.itemKey));
  const sentToday = planSends.filter((row) => {
    const at = new Date(row.sentAt);
    return Number.isFinite(at.getTime()) && localDate(at, zone) === today;
  }).length;
  if (sentToday >= PLAN_RULES.maxPerLocalDay) return null;

  const claimed = new Set(planSends.map((row) => row.itemKey));
  const due = plans
    .filter((plan) => !isPastDue(plan, now))
    .filter((plan) => plan.steps.some((step) => step.date === today && !step.done))
    .filter((plan) => !claimed.has(planItemKey(plan.planId, today)))
    .sort((a, b) => dueOrder(a) - dueOrder(b) || a.planId.localeCompare(b.planId));
  const first = due[0];
  if (!first) return null;
  return { planId: first.planId, date: today, itemKey: planItemKey(first.planId, today) };
}

function dueOrder(plan: AssignmentPlan): number {
  const due = plan.dueAt ? Date.parse(plan.dueAt) : Number.NaN;
  return Number.isFinite(due) ? due : Number.POSITIVE_INFINITY;
}

/**
 * The hand-off message: the prefix line, then plain facts. Titles come from the student and from
 * Polya's own writing, so each is flattened to one line and capped.
 */
export function formatPlanHandOff(plan: AssignmentPlan, date: string, now: Date, timezone: string): string {
  const zone = resolveTimeZone(timezone);
  const lines = [`type: plan step today`, `assignment: ${cleanText(plan.assignmentTitle, 160) || "Assignment"}`];
  if (plan.courseName) lines.push(`course: ${cleanText(plan.courseName, 160)}`);
  lines.push(`due: ${dueLine(plan, now, zone)}`);
  const todays = plan.steps.filter((step) => step.date === date && !step.done);
  lines.push("today's steps:", ...todays.map((step) => `- ${step.title}`));
  const done = plan.steps.filter((step) => step.done).length;
  lines.push(`steps done: ${done} of ${plan.steps.length}`);
  const next = plan.steps.find((step) => step.date > date && !step.done);
  lines.push(next ? `next step: ${describeExamDate(next.date, now, zone)}: ${next.title}` : "next step: none after today");
  lines.push(`plan_id: ${plan.planId}`);
  return [PLAN_PREFIX, lines.join("\n")].join("\n\n");
}

function dueLine(plan: Pick<AssignmentPlan, "dueAt">, now: Date, zone: string): string {
  const due = plan.dueAt ? new Date(plan.dueAt) : null;
  return due && Number.isFinite(due.getTime()) ? describeDue(due, now, zone) : "no due date";
}

/** A plan as the tools hand it to the agent: numbered steps, dates as a student would say them. */
export function planView(plan: AssignmentPlan, now: Date, timezone: string) {
  const zone = resolveTimeZone(timezone);
  return {
    plan_id: plan.planId,
    item_key: plan.itemKey,
    assignment: plan.assignmentTitle,
    course: plan.courseName ?? "Unknown course",
    due: dueLine(plan, now, zone),
    steps: plan.steps.map((step, index) => ({
      number: index + 1,
      step: step.title,
      date: step.date,
      day: describeExamDate(step.date, now, zone),
      overdue: !step.done && (daysUntilExam(step.date, now, zone) ?? 0) < 0,
      done: step.done,
    })),
  };
}
