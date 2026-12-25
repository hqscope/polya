import type { CheckInLink } from "../agent/lib/check-ins.ts";

/** A linked student in Los Angeles with check-ins on and 22 -> 8 quiet hours. */
export function checkInLink(fields: Pick<CheckInLink, "userId" | "threadId"> & Partial<CheckInLink>): CheckInLink {
  return { timezone: "America/Los_Angeles", checkInsEnabled: true, quietStart: 22, quietEnd: 8, ...fields };
}
