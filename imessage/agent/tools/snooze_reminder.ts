import { defineTool } from "eve/tools";
import { z } from "zod";

import { firstTextTime } from "../lib/check-ins.ts";
import { clearDueReminders } from "../lib/check-ins-db.ts";
import { formatLocalDateTimeZone, safeTimeZone } from "../lib/dates.ts";
import { serviceDb } from "../lib/db.ts";
import { findLinkByUser } from "../lib/link.ts";
import { assignmentView, isSubmitted, pickMiss, reminderTime } from "../lib/reminders.ts";
import { clearSnooze, findStudentAssignment, loadMarks, saveMarks } from "../lib/reminders-db.ts";
import { requireStudentId } from "../lib/student.ts";

export default defineTool({
  description:
    "Texts the student about one assignment at a time they choose, and stays quiet about it until then, when they ask to be reminded later (\"remind me tomorrow\", \"in 20 minutes\", \"not today\"). Pass the item_key from a check-in or upcoming_assignments when you have it, otherwise the title words. Give exactly one of `at`, `minutes`, `hours`, or `cancel`. An assignment holds one reminder: a new one replaces it. At most 14 days ahead. Texts go out on the hour and half hour, so the result says when it will really come, or that none will.",
  inputSchema: z.object({
    item_key: z.string().max(200).optional().describe("The item_key from a check-in or upcoming_assignments."),
    title: z.string().max(200).optional().describe("The assignment's title words, e.g. \"hw 7\"."),
    at: z
      .string()
      .max(40)
      .optional()
      .describe("The date and time on the student's own clock, with no UTC offset, e.g. 2026-10-16T20:00."),
    minutes: z.number().int().min(1).max(20_160).optional().describe("Minutes from now."),
    hours: z.number().int().min(1).max(336).optional().describe("Hours from now."),
    cancel: z.literal(true).optional().describe("Drops a reminder they asked for earlier. The usual check-ins about it go on."),
  }),
  label: { start: () => "Updating your reminders" },
  async execute({ item_key, title, at, minutes, hours, cancel }, ctx) {
    const userId = requireStudentId(ctx.session.auth);
    if (!item_key && !title) throw new Error("Pass the item_key or the assignment's title words.");
    if ([at, minutes, hours, cancel].filter((value) => value !== undefined).length !== 1) throw new Error("Pass exactly one of `at`, `minutes`, `hours`, or `cancel`.");

    const now = new Date();
    const db = serviceDb();
    const [pick, link] = await Promise.all([
      findStudentAssignment(userId, { itemKey: item_key, title }, now),
      findLinkByUser(db, userId),
    ]);
    const timeZone = safeTimeZone(link?.timezone);
    if (pick.kind !== "found") return { snoozed: false, ...pickMiss(pick, now, timeZone) };
    const { item } = pick;
    const assignment = assignmentView(item, [], now, timeZone);

    if (cancel) {
      await clearSnooze(userId, item.keys);
      return { cancelled: true, assignment };
    }
    const resume = reminderTime({ at, minutes, hours }, now, timeZone);
    if ("reason" in resume) return { snoozed: false, assignment, will_text: false, reason: resume.reason };
    if (isSubmitted(item.gradescopeStatus)) {
      return { snoozed: false, assignment, will_text: false, reason: "It's already turned in on Gradescope, so no reminder will come. Say so." };
    }
    const quiet = { timezone: timeZone, quietStart: link?.quiet_start ?? 0, quietEnd: link?.quiet_end ?? 0 };
    const textAt = firstTextTime(quiet, resume);
    // Saved, it would also silence the usual check-ins before the deadline.
    if (item.dueAt && textAt.getTime() >= Date.parse(item.dueAt)) {
      return { snoozed: false, assignment, will_text: false, reason: `The first time Polya could text (${formatLocalDateTimeZone(textAt, timeZone)}) isn't before it's due, so nothing was set. Say so, and ask for an earlier time.` };
    }

    const earlier = (await loadMarks(userId, item.keys))?.find((mark) => mark.status === "snoozed" && mark.until && Date.parse(mark.until) > now.getTime());
    if ((await saveMarks(userId, item.keys, "snoozed", resume)) === "unavailable") {
      return { snoozed: false, assignment, reason: "Couldn't save this right now, so a reminder may still come." };
    }
    await clearDueReminders(userId, item.keys);
    if (!link?.check_ins_enabled) {
      return { snoozed: true, assignment, will_text: false, reason: "Their check-ins are off, so no reminder will come. Say so, and offer to turn check-ins back on." };
    }
    return {
      snoozed: true,
      assignment,
      will_text: true,
      text_comes_around: formatLocalDateTimeZone(textAt, timeZone),
      ...(earlier?.until ? { replaces: formatLocalDateTimeZone(new Date(earlier.until), timeZone) } : {}),
      ...(firstTextTime({ ...quiet, quietEnd: quiet.quietStart }, resume) < textAt ? { note: "The time they asked for is in their quiet hours, so it comes when those end. Tell them." } : {}),
    };
  },
});
