// Database side of assignment plans. serviceDb() bypasses RLS, so every query filters by the
// linked student's user_id; a plan id from the model only resolves when it belongs to that student.
// Until 20261115003953_polya_imessage_assignment_plans.sql is applied, reads return null and
// writes return "unavailable", so the tools can say plans aren't available instead of failing.
import { z } from "zod";

import { loadReminderSends, parseRows } from "./check-ins-db.ts";
import { serviceDb } from "./db.ts";
import type { SentReminder } from "./exams.ts";
import { isMissingTableError } from "./notes.ts";
import { PLAN_KIND, PlanKindUnavailableError, type AssignmentPlan, type PlanStep } from "./plans.ts";
import { isMarkedAway, type ReminderItem } from "./reminders.ts";
import { loadMarks } from "./reminders-db.ts";

const PLANS_TABLE = "polya_imessage_assignment_plans";
const REMINDERS_TABLE = "polya_imessage_reminders";
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const COLUMNS = "id, user_id, item_key, item_keys, assignment_title, course_name, due_at, steps";
const PLANS_LIMIT = 20;
/** Plans stay listed for a day after the due time, so "how did my plan go" still finds them. */
const LISTED_AFTER_DUE_MS = 86_400_000;

const stepRow = z.object({ title: z.string(), date: z.string(), done: z.boolean().default(false) });

const planRow = z.object({
  id: z.string(),
  user_id: z.string(),
  item_key: z.string(),
  item_keys: z.array(z.string()).nullable(),
  assignment_title: z.string(),
  course_name: z.string().nullable(),
  due_at: z.string().nullable(),
  steps: z.array(stepRow).catch([]),
});

function toPlan(row: z.infer<typeof planRow>): AssignmentPlan {
  return {
    planId: row.id,
    userId: row.user_id,
    itemKey: row.item_key,
    itemKeys: row.item_keys && row.item_keys.length > 0 ? row.item_keys : [row.item_key],
    assignmentTitle: row.assignment_title,
    courseName: row.course_name,
    dueAt: row.due_at,
    steps: row.steps,
  };
}

function stepsJson(steps: readonly PlanStep[]) {
  return steps.map((step) => ({ title: step.title, date: step.date, done: step.done }));
}

/**
 * The student's current plans (due time not more than a day ago, or no due date), soonest due
 * first, minus plans whose assignment the student marked done. Null when the table doesn't exist.
 */
export async function loadActivePlans(userId: string, now: Date): Promise<AssignmentPlan[] | null> {
  const since = new Date(now.getTime() - LISTED_AFTER_DUE_MS).toISOString();
  const { data, error } = await serviceDb()
    .from(PLANS_TABLE)
    .select(COLUMNS)
    .eq("user_id", userId)
    .or(`due_at.is.null,due_at.gte.${since}`)
    .order("due_at", { ascending: true, nullsFirst: false })
    .limit(PLANS_LIMIT);
  if (isMissingTableError(error)) return null;
  if (error) throw new Error(`Couldn't load plans: ${error.message}`);
  const plans = parseRows(planRow, data).map(toPlan);
  if (plans.length === 0) return plans;
  // A plan drops out once its assignment is marked done (or snoozed, while the snooze lasts).
  // Without the marks table every plan stays.
  const marks = (await loadMarks(userId, plans.flatMap((plan) => plan.itemKeys)).catch(() => null)) ?? [];
  return plans.filter((plan) => !isMarkedAway({ keys: plan.itemKeys }, marks, now));
}

/** One of the student's plans by id, or null when it isn't theirs. "unavailable" without the table. */
export async function findPlan(userId: string, planId: string): Promise<AssignmentPlan | null | "unavailable"> {
  const { data, error } = await serviceDb().from(PLANS_TABLE).select(COLUMNS).eq("user_id", userId).eq("id", planId).maybeSingle();
  if (isMissingTableError(error)) return "unavailable";
  if (error) throw new Error(`Couldn't load that plan: ${error.message}`);
  const row = planRow.safeParse(data);
  return row.success ? toPlan(row.data) : null;
}

/** The student's plan for this assignment (any of its keys), or null. "unavailable" without the table. */
export async function findPlanForAssignment(userId: string, item: Pick<ReminderItem, "keys">): Promise<AssignmentPlan | null | "unavailable"> {
  const { data, error } = await serviceDb()
    .from(PLANS_TABLE)
    .select(COLUMNS)
    .eq("user_id", userId)
    // Any shared key counts: an assignment first seen on Gradescope keeps its plan once Canvas lists it too.
    .overlaps("item_keys", [...item.keys])
    .order("updated_at", { ascending: false })
    .limit(1);
  if (isMissingTableError(error)) return "unavailable";
  if (error) throw new Error(`Couldn't load the plan: ${error.message}`);
  const rows = parseRows(planRow, data);
  return rows[0] ? toPlan(rows[0]) : null;
}

/** Creates or replaces the student's plan for this assignment. */
export async function savePlan(
  userId: string,
  item: ReminderItem,
  steps: readonly PlanStep[],
  existing: AssignmentPlan | null,
): Promise<AssignmentPlan | "unavailable"> {
  const row = {
    user_id: userId,
    // An existing plan keeps its key, so its sent texts and id stay the same.
    item_key: existing?.itemKey ?? item.itemKey,
    item_keys: [...item.keys],
    assignment_title: item.title,
    course_name: item.courseName,
    due_at: item.dueAt,
    steps: stepsJson(steps),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await serviceDb()
    .from(PLANS_TABLE)
    .upsert(row, { onConflict: "user_id,item_key" })
    .select(COLUMNS)
    .single();
  if (isMissingTableError(error)) return "unavailable";
  if (error) throw new Error(`Couldn't save the plan: ${error.message}`);
  const parsed = planRow.safeParse(data);
  if (!parsed.success) throw new Error("Couldn't save the plan: the database returned no plan");
  return toPlan(parsed.data);
}

/** Replaces a plan's steps. */
export async function saveSteps(userId: string, planId: string, steps: readonly PlanStep[]): Promise<"saved" | "unavailable"> {
  const { error } = await serviceDb()
    .from(PLANS_TABLE)
    .update({ steps: stepsJson(steps), updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("id", planId);
  if (isMissingTableError(error)) return "unavailable";
  if (error) throw new Error(`Couldn't save the plan: ${error.message}`);
  return "saved";
}

export async function deletePlan(userId: string, planId: string): Promise<"deleted" | "unavailable"> {
  const { error } = await serviceDb().from(PLANS_TABLE).delete().eq("user_id", userId).eq("id", planId);
  if (isMissingTableError(error)) return "unavailable";
  if (error) throw new Error(`Couldn't remove the plan: ${error.message}`);
  return "deleted";
}

/** Reminder rows for these plan keys plus the student's last 26 hours. Null without the table. */
export async function loadPlanSends(userId: string, itemKeys: readonly string[], now: Date): Promise<SentReminder[] | null> {
  const rows = await loadReminderSends(userId, itemKeys, now);
  return rows?.map((row) => ({ itemKey: row.sourceId, kind: row.kind, sentAt: row.sentAt })) ?? null;
}

/**
 * Records a plan text before it's sent. The row id when this run won, null when an overlapping run
 * already claimed it. Throws PlanKindUnavailableError until the database accepts plan_step.
 */
export async function claimPlanReminder(userId: string, itemKey: string): Promise<number | string | null> {
  const { data, error } = await serviceDb()
    .from(REMINDERS_TABLE)
    .insert({ user_id: userId, item_key: itemKey, kind: PLAN_KIND })
    .select("id")
    .single();
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return null;
    if (error.code === CHECK_VIOLATION || isMissingTableError(error)) throw new PlanKindUnavailableError();
    throw new Error(`Couldn't record the plan text: ${error.message}`);
  }
  const row = z.object({ id: z.union([z.number(), z.string()]) }).safeParse(data);
  if (!row.success) throw new Error("Couldn't record the plan text: the insert returned no id");
  return row.data.id;
}

/** Deletes a claim whose message failed to send, so a later run can try again. */
export async function releasePlanReminder(userId: string, id: number | string): Promise<void> {
  const { error } = await serviceDb().from(REMINDERS_TABLE).delete().eq("user_id", userId).eq("id", id);
  if (error) throw new Error(`Couldn't release the plan text: ${error.message}`);
}
