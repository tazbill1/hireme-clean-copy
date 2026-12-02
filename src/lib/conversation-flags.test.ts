import { describe, expect, it } from "vitest";
import { appendKnowledge, cleanFlags, filterConversations, flagAlertRecipients, suggestedKnowledgeLine } from "./conversation-flags";
const row = (o: Partial<Parameters<typeof filterConversations>[0][number]> = {}) => ({ full_name: "Ann Lee", store_id: "s1", last_at: "2026-11-10T10:00:00Z", ai_paused: false, needs_attention: null, open_flags: [] as string[], ...o });
const base = { flagged: false, needsYou: false, paused: false, storeId: "", from: "", to: "", showTest: false };
const isTest = (n: string) => n.startsWith("QA");
describe("conversation flags", () => {
  it("keeps only the six known reasons, once each", () => expect(cleanFlags(["unsure", "unsure", "bogus", "pay_benefits"])).toEqual(["unsure", "pay_benefits"]));
  it("hides test applicants unless shown", () => {
    const rows = [row(), row({ full_name: "QA Test" })];
    expect(filterConversations(rows, base, isTest)).toHaveLength(1);
    expect(filterConversations(rows, { ...base, showTest: true }, isTest)).toHaveLength(2);
  });
  it("filters flagged, needs you, paused, store and dates", () => {
    const rows = [row({ open_flags: ["frustrated"] }), row({ needs_attention: "Wants a person" }), row({ ai_paused: true, store_id: "s2", last_at: "2026-11-12T10:00:00Z" })];
    expect(filterConversations(rows, { ...base, flagged: true }, isTest)).toHaveLength(1);
    expect(filterConversations(rows, { ...base, needsYou: true }, isTest)).toHaveLength(1);
    expect(filterConversations(rows, { ...base, paused: true }, isTest)).toHaveLength(1);
    expect(filterConversations(rows, { ...base, storeId: "s2" }, isTest)).toHaveLength(1);
    expect(filterConversations(rows, { ...base, from: "2026-11-11" }, isTest)).toHaveLength(1);
  });
  it("proposes a knowledge line and appends it on its own line", () => {
    expect(suggestedKnowledgeLine("  Tours are on Saturdays ")).toBe("Correction from the hiring team: Tours are on Saturdays");
    expect(appendKnowledge("A", "B")).toBe("A\nB");
    expect(appendKnowledge("", "B")).toBe("B");
  });
});

describe("flag alert recipients", () => {
  const sees = (ok: string[]) => (u: string) => ok.includes(u);
  it("alerts only the assigned recruiter when they can see the applicant", () =>
    expect(flagAlertRecipients("r1", sees(["r1", "hr1"]), ["hr1", "r1"])).toEqual(["r1"]));
  it("falls back to HR members who can see the applicant when none is assigned", () =>
    expect(flagAlertRecipients(null, sees(["hr1", "ga1"]), ["hr1", "ga1", "hr2", "hr1"])).toEqual(["hr1", "ga1"]));
  it("falls back to HR when the assigned recruiter lost access", () =>
    expect(flagAlertRecipients("r1", sees(["hr1"]), ["hr1", "r1"])).toEqual(["hr1"]));
});

describe("store-local conversation dates", () => {
  const rows = [
    row({ store_id: "central", last_at: "2026-11-23T05:30:00Z" }),
    row({ store_id: "eastern", last_at: "2026-11-23T05:30:00Z" }),
    row({ store_id: null, last_at: "2026-11-23T05:30:00Z" }),
  ];
  const zone = (id: string | null) => id === "eastern" ? "America/New_York" : id === "central" ? "America/Chicago" : null;
  it("All stores compares inclusive from/to dates in each conversation's store", () => {
    expect(filterConversations(rows, { ...base, from: "2026-11-23", to: "2026-11-23" }, isTest, zone).map(r => r.store_id)).toEqual(["eastern"]);
    expect(filterConversations(rows, { ...base, from: "2026-11-22", to: "2026-11-22" }, isTest, zone).map(r => r.store_id)).toEqual(["central", null]);
  });
  it("a selected store uses the same day rule as All stores", () => {
    expect(filterConversations(rows, { ...base, storeId: "central", from: "2026-11-22", to: "2026-11-22" }, isTest, zone)).toHaveLength(1);
    expect(filterConversations(rows, { ...base, storeId: "central", from: "2026-11-23" }, isTest, zone)).toHaveLength(0);
  });
});
