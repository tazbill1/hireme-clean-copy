import { describe, expect, it, vi } from "vitest";
import { recordSmsConsent } from "@/lib/sms-consent.server";
import { applyKeyword, deliverDue, queueText } from "@/lib/messaging/outbox.server";
import { welcomeOnApply } from "@/lib/workflows/run.server";
import { zonedTime } from "@/lib/messaging/core";
import { fakeSupabase } from "./fake-supabase";

const now = zonedTime("2026-11-23", "10:00", "America/Chicago");
function world(mode: "live" | "practice", consent: boolean) {
  return fakeSupabase({
    applications: [{ id: "app", org_id: "org", dealership_id: "store", job_id: "job", candidate_id: "candidate", full_name: "QA Consent", phone: "+12145550191", profile: {} }],
    candidates: [{ id: "candidate", org_id: "org", sms_opt_in: consent, sms_opted_out_at: null }],
    dealerships: [{ id: "store", org_id: "org", name: "QA Store", timezone: "America/Chicago", sms_number: "+12145550190", assistant_name: "Penny" }],
    jobs: [{ id: "job", org_id: "org", title: "Technician" }], messaging_settings: [{ org_id: "org", mode }], messages: [], sms_opt_outs: [],
  });
}
describe("current application texting consent", () => {
  it.each(["live", "practice"] as const)("blocks an unchecked welcome in %s with no provider delivery", async (mode) => {
    const { client, tables } = world(mode, false);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No network allowed"));
    try {
      await welcomeOnApply(client, "app", now);
      const result = await deliverDue(client, { now, ids: [String(tables["messages"]?.[0]?.["id"])] });
      expect(tables["messages"]?.[0]?.["status"]).toBe("blocked");
      expect(result.sent).toBe(0); expect(result.simulated).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); }
  });
  it("an unchecked repeat application revokes the older opt-in in this org only", async () => {
    const { client, tables } = world("practice", true);
    tables["candidates"]?.push({ id: "other", org_id: "other-org", sms_opt_in: true });
    await recordSmsConsent(client, "org", "candidate", false, undefined, "apply_form");
    expect(tables["candidates"]?.[0]?.["sms_opt_in"]).toBe(false);
    expect(tables["candidates"]?.[1]?.["sms_opt_in"]).toBe(true);
    await welcomeOnApply(client, "app", now);
    expect(tables["messages"]?.[0]?.["status"]).toBe("blocked");
  });
  it("rejects updating consent across orgs", async () => {
    const { client, tables } = world("practice", true);
    await expect(recordSmsConsent(client, "other-org", "candidate", false, undefined, "apply_form")).rejects.toThrow();
    expect(tables["candidates"]?.[0]?.["sms_opt_in"]).toBe(true);
  });
  it.each(["live", "practice"] as const)("rechecks consent before previously queued %s delivery", async (mode) => {
    const { client, tables } = world(mode, true);
    const row = await queueText(client, { applicationId: "app", party: "candidate", body: "Welcome", purpose: "welcome", now });
    expect(row.status).toBe("queued");
    await recordSmsConsent(client, "org", "candidate", false, undefined, "apply_form");
    const result = await deliverDue(client, { now, ids: [row.id] });
    expect(result).toEqual({ sent: 0, simulated: 0, blocked: 1, failed: 0 });
    expect(tables["messages"]?.[0]?.["sent_at"]).toBeUndefined();
  });
  it("does not authorize an older unchecked application when a later form opts in", async () => {
    const { client, tables } = world("practice", true);
    Object.assign(tables["applications"]?.[0] ?? {}, { profile: { sms_consent: false } });
    const row = await queueText(client, { applicationId: "app", party: "candidate", body: "Welcome", purpose: "welcome", now });
    expect(row.status).toBe("blocked");
  });
  it("preserves a later explicit START opt-in and subsequent STOP block", async () => {
    const { client, tables } = world("practice", false);
    Object.assign(tables["applications"]?.[0] ?? {}, { profile: { sms_consent: false } });
    await applyKeyword(client, { orgId: "org", candidateId: "candidate", phone: "+12145550191", keyword: "start", source: "sms" });
    const row = await queueText(client, { applicationId: "app", party: "candidate", body: "Reply", purpose: "assistant", now });
    expect(row.status).toBe("queued");
    await applyKeyword(client, { orgId: "org", candidateId: "candidate", phone: "+12145550191", keyword: "stop", source: "sms" });
    const blocked = await queueText(client, { applicationId: "app", party: "candidate", body: "Reply", purpose: "assistant", now });
    expect(blocked.status).toBe("blocked");
  });
});