import { describe, expect, it } from "vitest";
import { NUDGE_HOURS, NUDGE_LIMIT, SNOOZE_MS, nudgeVisible } from "@/lib/assistant-nudges";
describe("Ask suggestion limits", () => {
  it("shows at most three suggestions", () => expect(NUDGE_LIMIT).toBe(3));
  it("snoozes exactly one day", () => expect(SNOOZE_MS).toBe(86400000));
  it("requires four days without contact", () => expect(NUDGE_HOURS.noContact).toBe(96));
  it("looks ahead twenty-four hours for interviews", () => expect(NUDGE_HOURS.upcomingInterview).toBe(24));
  it("waits more than two days for feedback", () => expect(NUDGE_HOURS.missingFeedback).toBe(48));
  it("waits more than five days for offers", () => expect(NUDGE_HOURS.pendingOffer).toBe(120));
  it("flags new applicants at twenty-four hours", () => expect(NUDGE_HOURS.newApplicant).toBe(24));
  it("keeps dismissed nudges hidden and returns expired snoozes", () => {
    expect(nudgeVisible("dismissed", true, null, 100)).toBe(false);
    expect(nudgeVisible("snoozed", true, new Date(200).toISOString(), 100)).toBe(false);
    expect(nudgeVisible("snoozed", true, new Date(100).toISOString(), 100)).toBe(true);
    expect(nudgeVisible("new", false, null, 100)).toBe(false);
  });
});