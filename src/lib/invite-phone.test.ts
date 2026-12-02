import { describe, expect, it } from "vitest";
import { inviteInput, inviteTexting } from "@/lib/invites";

const base = { orgId: "00000000-0000-4000-8000-000000000000", email: "a@b.com", role: "recruiter" as const };

describe("invite phone", () => {
  it("is optional", () => expect(inviteInput.safeParse(base).success).toBe(true));
  it("accepts a 10-digit US number", () =>
    expect(inviteInput.safeParse({ ...base, phone: "555-0103" }).success).toBe(true));
  it("rejects a short number", () =>
    expect(inviteInput.safeParse({ ...base, phone: "555-1234" }).success).toBe(false));
});

describe("invite texting choices", () => {
  it("pre-sets nothing without a phone", () =>
    expect(inviteTexting({ role: "hiring_manager", textReminders: true, askByText: true })).toEqual({
      text_reminders: null,
      ask_by_text: false,
    }));
  it("defaults reminders on for hiring managers only", () => {
    expect(inviteTexting({ phone: "555-0103", role: "hiring_manager" }).text_reminders).toBe(true);
    expect(inviteTexting({ phone: "555-0103", role: "recruiter" }).text_reminders).toBe(false);
  });
  it("keeps HR's choices when a phone is given", () =>
    expect(
      inviteTexting({ phone: "555-0103", role: "hiring_manager", textReminders: false, askByText: true }),
    ).toEqual({ text_reminders: false, ask_by_text: true }));
  it("parses the new fields", () => {
    const r = inviteInput.parse({ ...base, phone: "555-0103", textReminders: true });
    expect(r.textReminders).toBe(true);
    expect(r.askByText).toBe(false);
  });
});
