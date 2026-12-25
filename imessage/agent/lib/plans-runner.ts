// The plan pass of the check-in loop, with its I/O injected so the ordering rules are testable:
// load plans -> select (plans.ts) -> claim -> send. Like the exam pass, a text is claimed in
// polya_imessage_reminders before it's sent and only sent when the claim won, so overlapping runs
// can't double-text. run-check-ins.ts wires the real database and iMessage hand-off.
import { resolveTimeZone, type CheckInLink } from "./check-ins.ts";
import type { SentReminder } from "./exams.ts";
import {
  formatPlanHandOff,
  planItemKey,
  selectPlanReminder,
  type AssignmentPlan,
} from "./plans.ts";
import { errorMessage } from "./text.ts";

type ClaimId = number | string;

export interface PlanReminderDeps {
  loadLinks(): Promise<readonly CheckInLink[]>;
  loadPlans(userId: string, now: Date): Promise<readonly AssignmentPlan[]>;
  loadSends(userId: string, itemKeys: readonly string[], now: Date): Promise<readonly SentReminder[]>;
  /** The claimed row's id when this run won, null when already claimed. */
  claim(userId: string, itemKey: string): Promise<ClaimId | null>;
  release(userId: string, id: ClaimId): Promise<void>;
  send(threadId: string, userId: string, message: string, claim: ClaimId): Promise<void>;
  logError?(message: string, details: Record<string, unknown>): void;
}

export interface PlanRunCounts {
  /** Linked students with check-ins on and a thread to text. */
  students: number;
  sent: number;
  alreadyClaimed: number;
  failed: number;
}

const STUDENT_CONCURRENCY = 4;

export async function processPlanReminders(deps: PlanReminderDeps, now: Date): Promise<PlanRunCounts> {
  const counts: PlanRunCounts = { students: 0, sent: 0, alreadyClaimed: 0, failed: 0 };
  const links = (await deps.loadLinks()).filter((link) => link.checkInsEnabled && link.threadId);
  counts.students = links.length;

  for (let i = 0; i < links.length; i += STUDENT_CONCURRENCY) {
    await Promise.all(
      links.slice(i, i + STUDENT_CONCURRENCY).map(async (link) => {
        try {
          const outcome = await remindStudent(deps, link, now);
          if (outcome === "sent") counts.sent += 1;
          else if (outcome === "already-claimed") counts.alreadyClaimed += 1;
        } catch (error) {
          counts.failed += 1;
          deps.logError?.("plan text failed for one student", { userId: link.userId, error: errorMessage(error) });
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
): Promise<"sent" | "nothing" | "already-claimed"> {
  const plans = await deps.loadPlans(link.userId, now);
  if (plans.length === 0) return "nothing";

  const keys = plans.flatMap((plan) => [...new Set(plan.steps.map((step) => planItemKey(plan.planId, step.date)))]);
  const sent = await deps.loadSends(link.userId, keys, now);

  const pick = selectPlanReminder({ link, plans, sent, now });
  if (!pick) return "nothing";
  const plan = plans.find((candidate) => candidate.planId === pick.planId);
  if (!plan) return "nothing";

  const id = await deps.claim(link.userId, pick.itemKey);
  if (id === null) return "already-claimed";

  try {
    await deps.send(link.threadId!, link.userId, formatPlanHandOff(plan, pick.date, now, resolveTimeZone(link.timezone)), id);
    return "sent";
  } catch (error) {
    // Treat a failed send as not delivered and free the claim so the next run retries.
    await deps.release(link.userId, id).catch((releaseError: unknown) =>
      deps.logError?.("couldn't release a plan text claim", { userId: link.userId, error: errorMessage(releaseError) }),
    );
    throw error;
  }
}
