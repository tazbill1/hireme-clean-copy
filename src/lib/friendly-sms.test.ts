import { describe, expect, it } from "vitest";
import { FRIENDLY_PURPOSES, friendlyText, greetingFor } from "./friendly-sms";
const at = (h: number) => Date.UTC(2026, 10, 16, h + 6); // Chicago is UTC-6 in November
describe("friendly staff texts", () => {
  it("greets by store time of day", () => {
    expect(greetingFor(at(11), "America/Chicago")).toBe("Good morning");
    expect(greetingFor(at(12), "America/Chicago")).toBe("Good afternoon");
    expect(greetingFor(at(16), "America/Chicago")).toBe("Good afternoon");
    expect(greetingFor(at(17), "America/Chicago")).toBe("Good evening");
  });
  it("keeps the brand first, uses the first name, and keeps codes and links", () => {
    const out = friendlyText("hireme by WerkandMe: 2 to decide. Reply 1 or 2. https://x.com/a", { name: "Staff Member", timeZone: "America/Chicago", now: at(9) });
    expect(out.startsWith("hireme by WerkandMe: Good morning, Staff Member!")).toBe(true);
    expect(out).toContain("Reply 1 or 2. https://x.com/a");
  });
  it("skips names that are emails", () => {
    expect(friendlyText("Hi", { name: "a@b.com", timeZone: "America/Chicago", now: at(18) }).startsWith("Good evening!")).toBe(true);
  });
});

describe("greeting only on unprompted texts", () => {
  it("covers manager summaries and reminders, never Ask-by-text replies", () => {
    expect(FRIENDLY_PURPOSES.has("manager_summary")).toBe(true);
    expect(FRIENDLY_PURPOSES.has("hiring_reminder")).toBe(true);
    expect(FRIENDLY_PURPOSES.has("staff_ask")).toBe(false);
  });
});
