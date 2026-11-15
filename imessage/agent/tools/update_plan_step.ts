import { defineTool } from "eve/tools";
import { z } from "zod";

import { localDateKey, safeTimeZone } from "../lib/dates.ts";
import { serviceDb } from "../lib/db.ts";
import { findLinkByUser } from "../lib/link.ts";
import { planView, updateStep } from "../lib/plans.ts";
import { findPlan, saveSteps } from "../lib/plans-db.ts";
import { requireStudentId } from "../lib/student.ts";

export default defineTool({
  description:
    "Changes one step of the student's assignment plan: mark it done (or not done), or move it to another day. Use it when the student says they finished a step, or asks to move one. Get plan_id and the step number from assignment_plans or a [polya plan] text. To reword or replace several steps, use save_assignment_plan instead.",
  inputSchema: z.object({
    plan_id: z.string().max(40).describe("The plan_id from assignment_plans or a [polya plan] text."),
    step_number: z.number().int().min(1).max(20).describe("The step's number as assignment_plans lists it."),
    done: z.boolean().optional().describe("True when the student finished the step."),
    date: z.string().max(10).optional().describe("A new local date for the step, YYYY-MM-DD."),
  }),
  label: { start: () => "Updating your plan" },
  async execute({ plan_id, step_number, done, date }, ctx) {
    const userId = requireStudentId(ctx.session.auth);
    if (done === undefined && date === undefined) throw new Error("Pass done, date, or both.");
    const now = new Date();
    const [plan, link] = await Promise.all([findPlan(userId, plan_id), findLinkByUser(serviceDb(), userId)]);
    if (plan === "unavailable") return { updated: false, reason: "Plans can't be changed right now." };
    if (!plan) return { updated: false, reason: "No plan with that id. Call assignment_plans to find it." };
    const timeZone = safeTimeZone(link?.timezone);
    const today = localDateKey(now, timeZone);
    const dueDate = plan.dueAt ? localDateKey(new Date(plan.dueAt), timeZone) : null;

    const next = updateStep(plan.steps, step_number, { done, date }, today, dueDate);
    if (!next.ok) return { updated: false, reason: next.reason, today, due_date: dueDate };
    if ((await saveSteps(userId, plan.planId, next.steps)) === "unavailable") {
      return { updated: false, reason: "Plans can't be changed right now." };
    }
    const updated = { ...plan, steps: next.steps };
    return {
      updated: true,
      plan: planView(updated, now, timeZone),
      all_done: next.steps.every((step) => step.done),
    };
  },
});
