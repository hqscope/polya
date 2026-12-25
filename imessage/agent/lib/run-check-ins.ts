// The check-in loop as one call, shared by the eve schedule (schedules/check-ins.ts) and the
// manual trigger route (channels/check-ins.ts). Each check-in is handed to the student's iMessage
// thread, where the agent writes the actual text (instructions/check-ins.md). After the check-ins,
// the same run texts exam reminders for exams students added in Study (exams.ts), then the steps of
// assignment plans students made by text (plans.ts), then texts
// students whose Gradescope or Canvas connection stopped working (reconnect.ts), then runs Noel's
// personal digest, which only ever reads and texts the hub owner (hub-digest.ts).
import type { SessionAuthContext } from "eve/context";
import type { ScheduleToFn } from "eve/schedules";

import photon from "../channels/photon.ts";
import { claimCheckIn, loadCheckInLinks, releaseCheckIns, reminderClaim, type CheckInClaimId } from "./check-ins-db.ts";
import { processCheckIns, type CheckInRunCounts } from "./check-ins-runner.ts";
import {
  claimExamReminder,
  loadExamFacts,
  loadExamSends,
  loadUpcomingExams,
  releaseExamReminder,
} from "./exams-db.ts";
import { processExamReminders, type ExamRunCounts } from "./exams-runner.ts";
import { claimPlanReminder, loadActivePlans, loadPlanSends, releasePlanReminder } from "./plans-db.ts";
import { processPlanReminders, type PlanRunCounts } from "./plans-runner.ts";
import { collectHubSnapshot } from "./hub-digest.ts";
import {
  claimHubItems,
  loadBriefAssignments,
  loadDigestSends,
  loadHubOwnerLink,
  loadHubSeen,
  releaseHubItems,
} from "./hub-digest-db.ts";
import { processHubDigest, type HubDigestCounts } from "./hub-digest-runner.ts";
import { appUrl } from "./link.ts";
import { hubOwner } from "./noel-hub.ts";
import { withHubReader } from "./noel-hub-client.ts";
import { processReconnectNotices, type ReconnectRunCounts } from "./reconnect.ts";
import {
  claimReconnectNotice,
  clearReconnectNotices,
  confirmReconnectNeeded,
  loadReconnectHealth,
  loadReconnectNotices,
} from "./reconnect-db.ts";
import { loadStudentReminderData } from "./reminders-db.ts";
import { CLAIMS_ATTRIBUTE, STUDENT_ATTRIBUTE } from "./student.ts";

export interface LoopRunCounts extends CheckInRunCounts {
  /** The exam pass, or null when it failed as a whole (the check-ins still ran). */
  exams: ExamRunCounts | null;
  /** The assignment-plan pass, or null when it failed as a whole (the check-ins still ran). */
  plans: PlanRunCounts | null;
  /** The reconnect pass, or null when it failed as a whole (the check-ins still ran). */
  reconnect: ReconnectRunCounts | null;
  /** Noel's personal digest, or null when it failed as a whole. Counts only, never content. */
  digest: HubDigestCounts | null;
}

/** Who a loop-started turn runs as. */
export type LoopPrincipal = "polya-check-ins" | "polya-exams" | "polya-plans" | "polya-reconnect" | "polya-digest" | "polya-fixes";

/**
 * The principal a loop-started turn runs as: the loop itself, carrying the student's Polya user id
 * (looked up server-side from the link row) so the agent's tools work in that session.
 */
function loopAuth(userId: string, principal: LoopPrincipal, claims: readonly CheckInClaimId[]): SessionAuthContext {
  return {
    authenticator: principal,
    principalType: "service",
    principalId: principal,
    attributes: { [STUDENT_ATTRIBUTE]: userId, [CLAIMS_ATTRIBUTE]: claims.map(String) },
  };
}

/**
 * Hands a message to the student's iMessage thread, where the agent writes the text. `to` is the
 * schedule's `to` or a route's `ctx.to`; both are eve's cross-channel hand-off. The channel frees
 * `claims` when no text comes of it, so the next run tries again.
 */
export async function handToStudent(
  to: ScheduleToFn,
  threadId: string,
  userId: string,
  message: string,
  principal: LoopPrincipal,
  claims: readonly CheckInClaimId[] = [],
): Promise<void> {
  // "queue": if the student is mid-conversation, the message waits for that reply to finish
  // instead of interrupting it.
  await to(photon, { adapterName: "imessage", threadId }).send(message, {
    auth: loopAuth(userId, principal, claims),
    turnPolicy: "queue",
  });
}

export async function runCheckIns(to: ScheduleToFn, now: Date): Promise<LoopRunCounts> {
  const checkIns = await processCheckIns(
    {
      loadLinks: loadCheckInLinks,
      // Canvas + Gradescope, minus submitted, done and snoozed assignments (reminders-db.ts).
      loadStudent: loadStudentReminderData,
      claim: claimCheckIn,
      release: releaseCheckIns,
      send: (threadId, userId, message, claims) => handToStudent(to, threadId, userId, message, "polya-check-ins", claims),
      logError(message, details) {
        console.error(`[polya check-ins] ${message}`, details);
      },
    },
    now,
  );

  // After the check-ins: at most one exam text per student per local day (exams.ts).
  const exams = await processExamReminders(
    {
      loadLinks: loadCheckInLinks,
      loadExams: loadUpcomingExams,
      loadSends: loadExamSends,
      loadFacts: loadExamFacts,
      claim: claimExamReminder,
      release: releaseExamReminder,
      send: (threadId, userId, message, id) => handToStudent(to, threadId, userId, message, "polya-exams", [reminderClaim(id)]),
      logError(message, details) {
        console.error(`[polya exams] ${message}`, details);
      },
    },
    now,
  ).catch((error: unknown) => {
    console.error("[polya exams] run failed", error instanceof Error ? error.message : error);
    return null;
  });

  // At most one plan text per student per local day, on a day with an unfinished step (plans.ts).
  const plans = await processPlanReminders(
    {
      loadLinks: loadCheckInLinks,
      loadPlans: loadActivePlans,
      loadSends: loadPlanSends,
      claim: claimPlanReminder,
      release: releasePlanReminder,
      send: (threadId, userId, message, id) => handToStudent(to, threadId, userId, message, "polya-plans", [reminderClaim(id)]),
      logError(message, details) {
        console.error(`[polya plans] ${message}`, details);
      },
    },
    now,
  ).catch((error: unknown) => {
    console.error("[polya plans] run failed", error instanceof Error ? error.message : error);
    return null;
  });

  // After the check-ins, so each Gradescope read is a hit on the 10-minute cache they just filled.
  const reconnect = await processReconnectNotices(
    {
      loadLinks: loadCheckInLinks,
      loadNotices: loadReconnectNotices,
      checkHealth: loadReconnectHealth,
      confirmBroken: confirmReconnectNeeded,
      claim: claimReconnectNotice,
      clear: clearReconnectNotices,
      send: (threadId, userId, message) => handToStudent(to, threadId, userId, message, "polya-reconnect"),
      logError(message, details) {
        console.error(`[polya reconnect] ${message}`, details);
      },
    },
    now,
    appUrl(),
  ).catch((error: unknown) => {
    console.error("[polya reconnect] run failed", error instanceof Error ? error.message : error);
    return null;
  });

  // Last, so a slow hub never delays students' check-ins. hubOwner() is null unless the hub is
  // fully configured, and the pass only ever loads the owner's own link.
  const digest = await processHubDigest(
    {
      hub: hubOwner(),
      loadOwnerLink: loadHubOwnerLink,
      loadDigestSends,
      loadSeen: loadHubSeen,
      claim: claimHubItems,
      release: releaseHubItems,
      collect: (hub, request) =>
        withHubReader(hub, (reader) => collectHubSnapshot(reader, request)).catch((error: unknown) => {
          // The transport's message can echo the hub's response; keep only the error's name.
          throw new Error(`couldn't reach the hub (${error instanceof Error ? error.name : "unknown error"})`);
        }),
      loadAssignments: loadBriefAssignments,
      send: (threadId, userId, message) => handToStudent(to, threadId, userId, message, "polya-digest"),
      logError(message, details) {
        console.error(`[polya digest] ${message}`, details);
      },
    },
    now,
  ).catch((error: unknown) => {
    console.error("[polya digest] run failed", error instanceof Error ? error.message : error);
    return null;
  });

  return { ...checkIns, exams, plans, reconnect, digest };
}
