import { describe, expect, it } from "vitest";
import { inboxCount, replyAlertReason } from "@/lib/reply-inbox";
describe("Applicant reply alerts", () => {
  it("normal Penny replies stay visible without escalation", () => expect(replyAlertReason("Yes, Tuesday works", {})).toBeNull());
  it("HUMAN alerts a recruiter", () => expect(replyAlertReason("HUMAN", {})).toBe("Asked for a person"));
  it("pay questions alert even when Penny owns the thread", () => expect(replyAlertReason("What is the salary?", {})).toBe("Asked about pay"));
  it("staff takeover alerts for every applicant reply", () => expect(replyAlertReason("Thanks", { ai_paused_at: "2026-11-12T23:00:00Z" })).toBe("Replied while staff is handling the conversation"));
  it("Penny handoff alerts use the handoff reason", () => expect(replyAlertReason("Okay", {}, "Needs HR help")).toBe("Needs HR help"));
  it("navigation counts unread messages, not applicants", () => expect(inboxCount([{ unread_count: 2 }, { unread_count: 3 }])).toBe(5));
});