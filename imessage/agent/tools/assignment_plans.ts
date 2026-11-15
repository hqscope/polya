import { defineTool } from "eve/tools";
import { z } from "zod";

import { safeTimeZone } from "../lib/dates.ts";
import { serviceDb } from "../lib/db.ts";
import { findLinkByUser } from "../lib/link.ts";
import { planView } from "../lib/plans.ts";
import { loadActivePlans } from "../lib/plans-db.ts";
import { requireStudentId } from "../lib/student.ts";

export default defineTool({
  description:
    "Read-only: the student's current assignment plans, each with its numbered steps, their dates, and which are done or overdue. Use it when the student asks about their plan or what's next, before changing a plan, and for follow-ups to a [polya plan] text. Pass plan_id or item_key for one plan; leave both out for all current plans.",
  inputSchema: z.object({
    plan_id: z.string().max(40).optional().describe("The plan_id from a [polya plan] text or an earlier plan."),
    item_key: z.string().max(200).optional().describe("The assignment's item_key."),
  }),
  label: { start: () => "Looking at your plans" },
  async execute({ plan_id, item_key }, ctx) {
    const userId = requireStudentId(ctx.session.auth);
    const now = new Date();
    const [plans, link] = await Promise.all([loadActivePlans(userId, now), findLinkByUser(serviceDb(), userId)]);
    if (plans === null) return { available: false, reason: "Plans aren't available right now." };
    const timeZone = safeTimeZone(link?.timezone);
    const shown = plans.filter(
      (plan) => (!plan_id || plan.planId === plan_id) && (!item_key || plan.itemKeys.includes(item_key)),
    );
    return {
      available: true,
      plans: shown.map((plan) => planView(plan, now, timeZone)),
      ...(shown.length === 0 ? { note: "No current plan matches. Offer to make one for an upcoming assignment." } : {}),
    };
  },
});
