import { describe, expect, it } from "vitest";
import { businessDaysSince, findStalled, type EscApp } from "@/lib/escalation";

// Noon Central time on a given date (CDT is UTC-5 in late October).
const ct = (ymd: string, hour = 12) =>
  Date.parse(`${ymd}T${String(hour + 5).padStart(2, "0")}:00:00Z`);

describe("businessDaysSince", () => {
  it("skips weekends and doesn't count the day of the last touch", () => {
    // Friday Oct 23 2026 -> Monday Oct 26: 1 business day
    expect(businessDaysSince(ct("2026-10-23"), ct("2026-10-26"))).toBe(1);
    // Friday -> Wednesday Oct 28: Mon, Tue, Wed = 3
    expect(businessDaysSince(ct("2026-10-23"), ct("2026-10-28"))).toBe(3);
    // Same day
    expect(businessDaysSince(ct("2026-10-27", 8), ct("2026-10-27", 17))).toBe(0);
    // Saturday -> Monday: 1
    expect(businessDaysSince(ct("2026-10-24"), ct("2026-10-26"))).toBe(1);
  });

  it("uses Central time for the day boundary", () => {
    // 10pm Central Monday is already Tuesday in UTC; still counts as Monday.
    const mondayNight = Date.parse("2026-10-27T03:00:00Z");
    expect(businessDaysSince(mondayNight, ct("2026-10-27"))).toBe(1);
  });
});

describe("findStalled", () => {
  const now = ct("2026-10-29"); // Thursday
  const app = (id: string, status: EscApp["status"], applied: string, open = false): EscApp => ({
    id,
    status,
    created_at: new Date(ct(applied)).toISOString(),
    open_to_other_stores: open,
  });

  it("flags early-stage candidates untouched for 3 business days", () => {
    const apps = [
      app("old", "new", "2026-10-23"), // Fri -> Thu = 4
      app("touched", "new", "2026-10-23"), // touched Tue -> 2
      app("fresh", "screening", "2026-10-27"), // Tue -> 2
      app("interview", "interview", "2026-10-01"), // owned, never escalates
      app("pooled", "new", "2026-10-01", true), // already in the open pool
      app("done", "new", "2026-10-01"), // already escalated once
    ];
    const touches = [
      { application_id: "touched", created_at: new Date(ct("2026-10-27")).toISOString() },
      {
        application_id: "done",
        created_at: new Date(ct("2026-10-10")).toISOString(),
        kind: "escalation",
      },
    ];
    expect(findStalled(apps, touches, now)).toEqual([
      { id: "old", lastActivity: ct("2026-10-23"), idleBusinessDays: 4 },
    ]);
  });
});

describe("store time zones and group days", () => {
  it("counts the day boundary in the store's own time zone", () => {
    // 12:30am Tuesday in Detroit is still 11:30pm Monday in Chicago, so Wednesday noon is
    // 1 business day later for a Michigan store but 2 for a Central one.
    const tuesdayEarlyEastern = Date.parse("2026-10-27T04:30:00Z");
    const wednesdayNoon = Date.parse("2026-10-28T17:00:00Z");
    expect(businessDaysSince(tuesdayEarlyEastern, wednesdayNoon, "America/Detroit")).toBe(1);
    expect(businessDaysSince(tuesdayEarlyEastern, wednesdayNoon, "America/Chicago")).toBe(2);
  });

  it("falls back to Central time for a missing or broken time zone", () => {
    const a = Date.parse("2026-10-27T04:30:00Z");
    const b = Date.parse("2026-10-28T17:00:00Z");
    expect(businessDaysSince(a, b, null)).toBe(2);
    expect(businessDaysSince(a, b, "Not/AZone")).toBe(2);
  });

  it("uses each applicant's own day count when given", () => {
    const now = ct("2026-10-29"); // Thursday
    const apps: EscApp[] = [
      { id: "fast", status: "new", created_at: new Date(ct("2026-10-27")).toISOString(), open_to_other_stores: false, days: 2 },
      { id: "slow", status: "new", created_at: new Date(ct("2026-10-23")).toISOString(), open_to_other_stores: false, days: 5 },
    ];
    expect(findStalled(apps, [], now).map((s) => s.id)).toEqual(["fast"]);
  });
});
