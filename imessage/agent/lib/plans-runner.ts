// The plan pass of the check-in loop, with its I/O injected so the ordering rules are testable:
// load plans -> select (plans.ts) -> claim -> send. Like the exam pass, a text is claimed in
// polya_imessage_reminders before it's sent and only sent when the claim won, so overlapping runs
// can't double-text. run-check-ins.ts wires the real database and iMessage hand-off.
import { resolveTimeZone, type CheckInLink } from "./check-ins.ts";
import type { SentReminder } from "./exams.ts";
import {
  PlanKindUnavailableError,
  formatPlanHandOff,
  planItemKey,
  selectPlanReminder,
  type AssignmentPlan,
} from "./plans.ts";

type ClaimId = number | string;

export interface PlanReminderDeps {
  loadLinks(): Promise<readonly CheckInLink[]>;
  /** Null when the plans table doesn't exist yet. */
  loadPlans(userId: string, now: Date): Promise<readonly AssignmentPlan[] | null>;
  /** Null when the reminders table doesn't exist yet. */
  loadSends(userId: string, itemKeys: readonly string[], now: Date): Promise<readonly SentReminder[] | null>;
  /** The claimed row's id when this run won, null when already claimed. Throws PlanKindUnavailableError. */
  claim(userId: string, itemKey: string): Promise<ClaimId | null>;
  release(userId: string, id: ClaimId): Promise<void>;
  send(threadId: string, userId: string, message: string): Promise<void>;
  logError?(message: string, details: Record<string, unknown>): void;
}

export interface PlanRunCounts {
  /** Linked students with check-ins on and a thread to text. */
  students: number;
  sent: number;
  alreadyClaimed: number;
  failed: number;
  /** True when the database doesn't accept plan texts yet; nothing was sent. */
  unavailable: boolean;
}

const STUDENT_CONCURRENCY = 4;

export async function processPlanReminders(deps: PlanReminderDeps, now: Date): Promise<PlanRunCounts> {
  const counts: PlanRunCounts = { students: 0, sent: 0, alreadyClaimed: 0, failed: 0, unavailable: false };
  const links = (await deps.loadLinks()).filter((link) => link.checkInsEnabled && link.threadId);
  counts.students = links.length;

  for (let i = 0; i < links.length && !counts.unavailable; i += STUDENT_CONCURRENCY) {
    await Promise.all(
      links.slice(i, i + STUDENT_CONCURRENCY).map(async (link) => {
        try {
          const outcome = await remindStudent(deps, link, now, () => counts.unavailable);
          if (outcome === "sent") counts.sent += 1;
          else if (outcome === "already-claimed") counts.alreadyClaimed += 1;
          else if (outcome === "unavailable") counts.unavailable = true;
        } catch (error) {
          counts.failed += 1;
          deps.logError?.("plan text failed for one student", { userId: link.userId, error: describe(error) });
        }
      }),
    );
  }
  return counts;
}

async function remindStudent(
  deps: PlanReminderDeps,
  link: CheckInLink,
  now: Date,
  isUnavailable: () => boolean,
): Promise<"sent" | "nothing" | "already-claimed" | "unavailable"> {
  const plans = await deps.loadPlans(link.userId, now);
  if (plans === null) return "unavailable";
  if (plans.length === 0) return "nothing";

  const keys = plans.flatMap((plan) => [...new Set(plan.steps.map((step) => planItemKey(plan.planId, step.date)))]);
  const sent = await deps.loadSends(link.userId, keys, now);
  if (sent === null) return "unavailable";

  const pick = selectPlanReminder({ link, plans, sent, now });
  if (!pick || isUnavailable()) return "nothing";
  const plan = plans.find((candidate) => candidate.planId === pick.planId);
  if (!plan) return "nothing";

  let id: ClaimId | null;
  try {
    id = await deps.claim(link.userId, pick.itemKey);
  } catch (error) {
    if (error instanceof PlanKindUnavailableError) return "unavailable";
    throw error;
  }
  if (id === null) return "already-claimed";

  try {
    await deps.send(link.threadId!, link.userId, formatPlanHandOff(plan, pick.date, now, resolveTimeZone(link.timezone)));
    return "sent";
  } catch (error) {
    // Treat a failed send as not delivered and free the claim so the next run retries.
    await deps.release(link.userId, id).catch((releaseError: unknown) =>
      deps.logError?.("couldn't release a plan text claim", { userId: link.userId, error: describe(releaseError) }),
    );
    throw error;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
