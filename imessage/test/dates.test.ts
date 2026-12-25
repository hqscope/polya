import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  calendarDaysBetween,
  describeDue,
  formatLocalDateTime,
  hasUtcOffset,
  hoursUntilUtcMidnight,
  isValidTimeZone,
  localDateKey,
  localToInstant,
  formatLocalDateTimeZone,
  localTimeContext,
  safeTimeZone,
} from "../agent/lib/dates.ts";

const LA = "America/Los_Angeles";
const NY = "America/New_York";

describe("timezones", () => {
  it("accepts IANA names and rejects others", () => {
    assert.equal(isValidTimeZone(LA), true);
    assert.equal(isValidTimeZone("UTC"), true);
    assert.equal(isValidTimeZone("Pacific Time"), false);
    assert.equal(isValidTimeZone(""), false);
  });

  it("falls back for a missing or unknown timezone", () => {
    assert.equal(safeTimeZone(NY), NY);
    assert.equal(safeTimeZone(null), LA);
    assert.equal(safeTimeZone("Mars/Olympus"), LA);
  });
});

describe("local dates", () => {
  // 2026-10-16 05:30 UTC is still Oct 15 in Los Angeles (PDT, UTC-7) but Oct 16 in New York.
  const instant = new Date("2026-10-16T05:30:00Z");

  it("uses the student's calendar date", () => {
    assert.equal(localDateKey(instant, LA), "2026-10-15");
    assert.equal(localDateKey(instant, NY), "2026-10-16");
  });

  it("counts calendar days, not 24-hour blocks", () => {
    const now = new Date("2026-10-16T06:00:00Z"); // Oct 15, 11:00 PM in LA
    const due = new Date("2026-10-16T08:00:00Z"); // Oct 16, 1:00 AM in LA
    assert.equal(calendarDaysBetween(now, due, LA), 1);
  });

  it("formats a local date and time", () => {
    assert.equal(formatLocalDateTime(new Date("2026-10-16T06:59:00Z"), LA), "Thu, Oct 15, 11:59 PM");
  });
});

describe("describeDue", () => {
  const now = new Date("2026-10-15T19:00:00Z"); // Thu, Oct 15, 12:00 PM in LA

  it("says today and tomorrow", () => {
    assert.equal(describeDue(new Date("2026-10-16T06:59:00Z"), now, LA), "today at 11:59 PM");
    assert.equal(describeDue(new Date("2026-10-16T16:00:00Z"), now, LA), "tomorrow at 9:00 AM");
  });

  it("names the weekday within a week", () => {
    assert.equal(describeDue(new Date("2026-10-18T00:00:00Z"), now, LA), "Saturday at 5:00 PM");
  });

  it("gives the date further out", () => {
    assert.equal(describeDue(new Date("2026-10-31T06:59:00Z"), now, LA), "Fri, Oct 30, 11:59 PM");
  });

  it("follows the student's timezone", () => {
    // 11:59 PM in LA is 2:59 AM the next day in New York.
    assert.equal(describeDue(new Date("2026-10-16T06:59:00Z"), now, NY), "tomorrow at 2:59 AM");
  });
});

describe("context and resets", () => {
  it("states the student's local time with the timezone", () => {
    assert.equal(
      localTimeContext(new Date("2026-10-15T22:04:00Z"), LA),
      "The student's local time is Thursday, October 15, 2026 at 3:04 PM (America/Los_Angeles).",
    );
  });

  it("counts whole hours to the next UTC midnight", () => {
    assert.equal(hoursUntilUtcMidnight(new Date("2026-10-15T19:00:00Z")), 5);
    assert.equal(hoursUntilUtcMidnight(new Date("2026-10-15T19:30:00Z")), 5);
    assert.equal(hoursUntilUtcMidnight(new Date("2026-10-15T23:59:00Z")), 1);
  });
});

describe("times from the model", () => {
  it("tells a time with its zone from one without", () => {
    for (const ok of ["2026-10-16T09:00:00-07:00", "2026-10-16T16:00:00Z", "2026-10-16T16:00:00.000+0530", "2026-10-16T09:00-07"]) {
      assert.equal(hasUtcOffset(ok), true, ok);
    }
    for (const bad of ["2026-10-16T09:00:00", "2026-10-16T09:00", "2026-10-16", "tomorrow"]) assert.equal(hasUtcOffset(bad), false, bad);
  });
});

describe("a time on the student's own clock", () => {
  const utc = (local: string, zone = LA) => localToInstant(local, zone)?.toISOString() ?? null;

  it("follows daylight saving on both sides of a change", () => {
    assert.equal(utc("2026-10-31T20:00"), "2026-11-01T03:00:00.000Z");
    assert.equal(utc("2026-11-01T20:00"), "2026-11-02T04:00:00.000Z");
    assert.equal(utc("2027-03-13T20:00"), "2027-03-14T04:00:00.000Z");
    assert.equal(utc("2027-03-14T08:00"), "2027-03-14T15:00:00.000Z");
  });

  it("takes the first of a repeated hour and moves a skipped one forward", () => {
    assert.equal(utc("2026-11-01T01:30"), "2026-11-01T08:30:00.000Z");
    assert.equal(utc("2027-03-14T02:30"), "2027-03-14T10:30:00.000Z");
  });

  it("works east of UTC and refuses what isn't a time", () => {
    assert.equal(utc("2026-10-16T08:00", "Asia/Kolkata"), "2026-10-16T02:30:00.000Z");
    for (const bad of ["2026-10-16", "8 PM", "2026-10-16T25:00", "2026-10-16T20:00Z"]) assert.equal(utc(bad), null, bad);
  });

  it("names the zone it used", () => {
    assert.equal(formatLocalDateTimeZone(new Date("2026-10-16T03:00:00Z"), LA), "Thu, Oct 15, 8:00 PM PDT");
  });
});
