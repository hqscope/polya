import { defineTool } from "eve/tools";
import { z } from "zod";

import { localDateKey, safeTimeZone } from "../lib/dates.ts";
import { serviceDb } from "../lib/db.ts";
import { findLinkByUser } from "../lib/link.ts";
import { cleanSteps, PLAN_RULES, planView } from "../lib/plans.ts";
import { deletePlan, findPlanForAssignment, savePlan } from "../lib/plans-db.ts";
import { assignmentView } from "../lib/reminders.ts";
import { findStudentAssignment } from "../lib/reminders-db.ts";
import { requireStudentId } from "../lib/student.ts";

const MAX_MATCHES = 5;
const UNAVAILABLE = "Plans can't be saved right now. Tell the student you can still go over the steps together here.";

export default defineTool({
  description:
    "Saves the student's plan for one assignment: a few dated steps the student will do themselves, which they agreed to. Polya then texts them on each step's day. Saving again replaces the plan (steps they already finished stay done when the wording matches). Pass an empty steps list to remove the plan. Pass the item_key from a check-in or upcoming_assignments when you have it, otherwise the title words. Dates are the student's local dates as YYYY-MM-DD, from today up to the due date.",
  inputSchema: z.object({
    item_key: z.string().max(200).optional().describe("The item_key from a check-in or upcoming_assignments."),
    title: z.string().max(200).optional().describe("The assignment's title words, e.g. \"ps 4\"."),
    steps: z
      .array(
        z.object({
          step: z.string().max(200).describe("What the student does, e.g. \"Read section 3.2 and list the formulas\"."),
          date: z.string().max(10).describe("The student's local date for this step, YYYY-MM-DD."),
        }),
      )
      .max(PLAN_RULES.maxSteps)
      .describe(`1 to ${PLAN_RULES.maxSteps} steps, or an empty list to remove the plan.`),
  }),
  label: { start: () => "Saving your plan" },
  async execute({ item_key, title, steps }, ctx) {
    const userId = requireStudentId(ctx.session.auth);
    if (!item_key && !title) throw new Error("Pass the item_key or the assignment's title words.");
    const now = new Date();
    const [pick, link] = await Promise.all([
      findStudentAssignment(userId, { itemKey: item_key, title }, now),
      findLinkByUser(serviceDb(), userId),
    ]);
    const timeZone = safeTimeZone(link?.timezone);

    if (pick.kind === "none") {
      return { saved: false, reason: "No recent or upcoming assignment matches. Ask the student for the name as it appears in their course." };
    }
    if (pick.kind === "ambiguous") {
      return {
        saved: false,
        reason: "Several assignments match. Ask the student which one they meant.",
        matches: pick.items.slice(0, MAX_MATCHES).map((item) => assignmentView(item, [], now, timeZone)),
      };
    }
    const item = pick.item;
    if (item.dueAt && Date.parse(item.dueAt) <= now.getTime()) {
      return { saved: false, reason: "That assignment's due time has already passed, so there's nothing left to plan." };
    }

    const existing = await findPlanForAssignment(userId, item);
    if (existing === "unavailable") return { saved: false, reason: UNAVAILABLE };

    if (steps.length === 0) {
      if (!existing) return { saved: false, reason: "There's no plan for that assignment." };
      if ((await deletePlan(userId, existing.planId)) === "unavailable") return { saved: false, reason: UNAVAILABLE };
      return { saved: true, removed: true };
    }

    const today = localDateKey(now, timeZone);
    const dueDate = item.dueAt ? localDateKey(new Date(item.dueAt), timeZone) : null;
    const cleaned = cleanSteps(
      steps.map((s) => ({ title: s.step, date: s.date })),
      existing?.steps ?? [],
      today,
      dueDate,
    );
    if (!cleaned.ok) return { saved: false, reason: cleaned.reason, today, due_date: dueDate };

    const plan = await savePlan(userId, item, cleaned.steps, existing);
    if (plan === "unavailable") return { saved: false, reason: UNAVAILABLE };
    return {
      saved: true,
      plan: planView(plan, now, timeZone),
      texts_on_step_days: link?.check_ins_enabled !== false,
    };
  },
});
