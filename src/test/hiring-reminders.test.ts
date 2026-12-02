import { describe, expect, it, vi } from "vitest";
import { reminderPreference, reminderReply } from "@/lib/hiring-reminders";
import { isInSendWindow, zonedTime } from "@/lib/messaging/core";
import { fakeSupabase } from "./fake-supabase";
import { queueText, deliverDue } from "@/lib/messaging/outbox.server";

describe("Hiring reminder safety", () => {
  it("defaults on only for hiring managers and respects an explicit opt-out", () => {
    expect(reminderPreference(undefined, "hiring_manager")).toBe(true);
    expect(reminderPreference(undefined, "recruiter")).toBe(false);
    expect(reminderPreference(false, "hiring_manager")).toBe(false);
  });
  it("accepts only feedback, self-assignment, HR and STOP REMINDERS codes", () => {
    expect(reminderReply("1H")).toEqual({ position: 1, code: "H" });
    expect(reminderReply("25R")).toEqual({ position: 25, code: "R" });
    expect(reminderReply("STOP REMINDERS")).toEqual({ stop: true });
    expect(reminderReply("1")).toBeNull(); expect(reminderReply("1OFFER")).toBeNull(); expect(reminderReply("26H")).toBeNull();
  });
  it("uses ABC Monday–Saturday 8 AM–6 PM store-local window", () => {
    const window = { start: "08:00", end: "18:00", days: [1,2,3,4,5,6], timeZone: "America/Chicago" };
    expect(isInSendWindow(zonedTime("2026-11-13", "08:00", window.timeZone), window)).toBe(true);
    expect(isInSendWindow(zonedTime("2026-11-13", "18:00", window.timeZone), window)).toBe(false);
    expect(isInSendWindow(zonedTime("2026-11-14", "12:00", window.timeZone), window)).toBe(true);
    expect(isInSendWindow(zonedTime("2026-11-15", "12:00", window.timeZone), window)).toBe(false);
  });
  it("simulates a manager reminder without texting an applicant or contacting a provider", async () => {
    const now = zonedTime("2026-11-13", "12:00", "America/Chicago");
    const { client, tables } = fakeSupabase({ applications: [{ id: "a", org_id: "abc", dealership_id: "s", job_id: "j", phone: "+12025550101" }], dealerships: [{ id: "s", timezone: "America/Chicago", sms_number: "+12025550102" }], jobs: [{ id: "j" }], messaging_settings: [{ org_id: "abc", mode: "practice" }] });
    client.rpc = vi.fn(async () => ({ data: true, error: null }));
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    try {
      const row = await queueText(client, { applicationId: "a", party: "manager", body: "QA reminder", purpose: "hiring_reminder", hiringReminderId: "r", to: "+12025550103", now });
      expect(await deliverDue(client, { ids: [row.id], now })).toMatchObject({ simulated: 1 });
      expect(tables["messages"]?.[0]).toMatchObject({ party: "manager", to_phone: "+12025550103", hiring_reminder_id: "r", status: "simulated" });
      expect(fetch).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
  it("blocks delivery when preference, scope, mode or window no longer allows it", async () => {
    const { client, tables } = fakeSupabase({ messages: [{ id: "m", status: "queued", channel: "sms", purpose: "hiring_reminder", hiring_reminder_id: "r", scheduled_for: "2020-01-01T00:00:00Z" }] });
    client.rpc = vi.fn(async () => ({ data: false, error: null }));
    expect(await deliverDue(client)).toMatchObject({ blocked: 1 });
    expect(tables["messages"]?.[0]?.["status"]).toBe("blocked");
  });
});