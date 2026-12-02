import { describe, expect, it } from "vitest";
import { checkinSchedule, departureFromCheckin } from "@/lib/retention";
import { storeDay } from "@/lib/store-dates";

describe("retention check-ins", () => {
  it("never recalculates a saved due date when the hire-day time zone changes", () => {
    expect(checkinSchedule(null, "2026-11-23T05:30:00Z", [30, 60], "America/Chicago", [{ day_mark: 30, due_on: "2026-12-23" }])).toEqual([
      { mark: 30, due: "2026-12-23" }, { mark: 60, due: "2027-01-21" },
    ]);
  });
  it("uses the store's hire day for 30/60/90 but preserves an explicit start date", () => {
    expect(checkinSchedule(null, "2026-11-23T05:30:00Z", [30, 60, 90], "America/Chicago")).toEqual([
      { mark: 30, due: "2026-12-22" }, { mark: 60, due: "2027-01-21" }, { mark: 90, due: "2027-02-20" },
    ]);
    expect(checkinSchedule(null, "2026-11-23T05:30:00Z", [30], "America/New_York")).toEqual([{ mark: 30, due: "2026-12-23" }]);
    expect(checkinSchedule("2026-11-23", "2026-11-23T05:30:00Z", [30], "America/Chicago")).toEqual([{ mark: 30, due: "2026-12-23" }]);
  });

  it("records an early check-in departure on the store's today", () => {
    expect(departureFromCheckin("2026-12-23", storeDay("2026-11-23T05:30:00Z", "America/Chicago"))).toBe("2026-11-22");
  });
  it("schedules 30/60/90 from the start date, falling back to the hire date", () => {
    expect(checkinSchedule("2026-01-01", "2025-12-20T15:00:00Z")).toEqual([
      { mark: 30, due: "2026-01-31" },
      { mark: 60, due: "2026-03-02" },
      { mark: 90, due: "2026-04-01" },
    ]);
    expect(checkinSchedule(null, "2026-01-01T15:00:00Z")[0]).toEqual({
      mark: 30,
      due: "2026-01-31",
    });
    expect(checkinSchedule(null, null)).toEqual([]);
  });

  it("records a departure no later than the day before the missed mark", () => {
    // Recorded late: departure lands the day before the mark, so they don't count as retained.
    expect(departureFromCheckin("2026-03-02", "2026-03-10")).toBe("2026-03-01");
    // Recorded early (before the mark): use today.
    expect(departureFromCheckin("2026-03-02", "2026-02-20")).toBe("2026-02-20");
  });
});
