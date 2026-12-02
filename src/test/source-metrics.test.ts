import { describe, expect, it } from "vitest";
import { closingPct, costPerHire, monthStart, sourceMetrics, storeLeaderboard, type MetricApp } from "@/lib/source-metrics";

const app = (id: string, source: string, hired: boolean, store = "s1"): MetricApp =>
  ({ id, source_channel: source, status: hired ? "hired" : "new", hired_at: null, dealership_id: store });

describe("source metrics", () => {
  it("closing % is hires divided by leads", () => {
    expect(closingPct(10, 2)).toBe(20);
    expect(closingPct(0, 0)).toBe(0);
  });
  it("cost per hire needs a cost and at least one hire", () => {
    expect(costPerHire(1200, 3)).toBe(400);
    expect(costPerHire(1200, 0)).toBeNull();
    expect(costPerHire(null, 3)).toBeNull();
  });
  it("referral cost is bonuses owed or paid, not void or ineligible", () => {
    const apps = [app("a", "Employee referral", true), app("b", "Employee referral", true), app("c", "Employee referral", false)];
    const rows = sourceMetrics(apps, [
      { applicant_id: "a", amount: 500, status: "paid" }, { applicant_id: "b", amount: 300, status: "pending" },
      { applicant_id: "c", amount: 999, status: "void" },
    ], []);
    expect(rows[0]).toMatchObject({ source: "Employee referral", leads: 3, hires: 2, closing: 67, cost: 800, costPerHire: 400 });
  });
  it("other sources use entered spend; no spend means unknown cost", () => {
    const rows = sourceMetrics([app("a", "Indeed", true), app("b", "Indeed", false), app("c", "Walk-in", true)], [],
      [{ source: "Indeed", amount: 1000 }, { source: "Indeed", amount: 500 }]);
    expect(rows.find((r) => r.source === "Indeed")).toMatchObject({ leads: 2, hires: 1, cost: 1500, costPerHire: 1500 });
    expect(rows.find((r) => r.source === "Walk-in")?.costPerHire).toBeNull();
  });
  it("ranks stores by referral hires", () => {
    const rows = storeLeaderboard([app("a", "Employee referral", true, "s2"), app("b", "Employee referral", false, "s1"), app("c", "Indeed", true, "s1")],
      [{ id: "s1", name: "Alpha" }, { id: "s2", name: "Beta" }]);
    expect(rows.map((r) => r.name)).toEqual(["Beta", "Alpha"]);
    expect(rows[1]).toMatchObject({ referrals: 1, hires: 0 });
  });
  it("month keys", () => {
    expect(monthStart("2026-11")).toBe("2026-11-01");
    expect(monthStart("2026-13")).toBeNull();
  });
});

import { referrerKey } from "@/lib/source-metrics-referrer";
describe("referring employee match", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(referrerKey("  Mary-Ann  O'Neil ")).toBe(referrerKey("maryann oneil"));
    expect(referrerKey("Bob Smith")).not.toBe(referrerKey("Rob Smith"));
  });
});
