import { describe, expect, it } from "vitest";
import { inStoreDateRange, isNewToday, isStoreUpcoming, storeDate, storeDateQueryBound, storeDay } from "@/lib/store-dates";

describe("store calendar dates", () => {
  const now = Date.parse("2026-11-23T07:30:00Z");
  const applied = "2026-11-23T05:30:00Z";

  it("Ask calendar search includes each store's own start day and excludes its end day", () => {
    expect(inStoreDateRange(applied, "2026-11-23", "2026-11-24", "America/New_York")).toBe(true);
    expect(inStoreDateRange(applied, "2026-11-23", "2026-11-24", "America/Chicago")).toBe(false);
    expect(inStoreDateRange(applied, "2026-11-22", "2026-11-23", "America/Chicago")).toBe(true);
    expect(inStoreDateRange(applied, "2026-11-22", "2026-11-23", "America/New_York")).toBe(false);
  });

  it("date searches preserve explicit instant bounds and include boundary stores in reads", () => {
    expect(inStoreDateRange(applied, "2026-11-23T05:00:00Z", "2026-11-23T06:00:00Z", "America/Chicago")).toBe(true);
    expect(storeDateQueryBound("2026-11-23")).toBe("2026-11-21T12:00:00.000Z");
    expect(storeDateQueryBound("2026-11-23", true)).toBe("2026-11-24T12:00:00.000Z");
  });

  it("saved due dates never shift, while sent instants follow the store", () => {
    expect(storeDate("2026-11-23", "America/Los_Angeles")).toBe("2026-11-23");
    expect(storeDate(applied, "America/Chicago")).toBe("2026-11-22");
    expect(storeDate(applied, "America/New_York")).toBe("2026-11-23");
  });

  it("New today excludes archived applicants without excluding current applicants", () => {
    expect(isNewToday({ created_at: "2026-11-23T07:00:00Z", archived_at: null }, "America/Chicago", now)).toBe(true);
    expect(isNewToday({ created_at: "2026-11-23T07:00:00Z", archived_at: "2026-11-23T07:10:00Z" }, "America/Chicago", now)).toBe(false);
  });

  it("All stores judges each applicant's today by their own clock", () => {
    expect(isNewToday({ created_at: applied }, "America/Chicago", now)).toBe(false);
    expect(isNewToday({ created_at: applied }, "America/Los_Angeles", now)).toBe(true);
  });

  it("departure date uses the store day rather than the UTC date", () => {
    expect(storeDay(applied, "America/Chicago")).toBe("2026-11-22");
    expect(storeDay(applied, "America/New_York")).toBe("2026-11-23");
  });

  it("CSV applied date uses each applicant's store day", () => {
    const zones = ["America/Chicago", "America/New_York"];
    expect(zones.map(zone => storeDay(applied, zone))).toEqual(["2026-11-22", "2026-11-23"]);
  });

  it("Reschedule includes earlier today only in the interview's own store", () => {
    expect(isStoreUpcoming(applied, "America/Chicago", now)).toBe(false);
    expect(isStoreUpcoming(applied, "America/Los_Angeles", now)).toBe(true);
    expect(isStoreUpcoming("2026-11-24T08:00:00Z", "America/Chicago", now)).toBe(true);
  });

  it("Reschedule follows calendar days across the daylight-saving boundary", () => {
    expect(isStoreUpcoming("2026-11-01T05:30:00Z", "America/Chicago", Date.parse("2026-11-02T05:30:00Z"))).toBe(true);
    expect(isStoreUpcoming("2026-11-01T04:30:00Z", "America/Chicago", Date.parse("2026-11-02T05:30:00Z"))).toBe(false);
  });

  it("missing, empty and invalid time zones fall back to America/Chicago", () => {
    for (const zone of [undefined, null, "", "invalid-zone"]) {
      expect(storeDay(applied, zone)).toBe("2026-11-22");
      expect(isStoreUpcoming(applied, zone, now)).toBe(false);
    }
  });
});