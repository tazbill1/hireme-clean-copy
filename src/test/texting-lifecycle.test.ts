import { afterEach, describe, expect, it, vi } from "vitest";
import { automatedText, canAiBook, humanOwnsTexts, progressAfterReply, readyForManager, textingProgress } from "@/lib/texting-lifecycle";
import { takeOverTexts } from "@/lib/texting-takeover.server";
import { deliverDue, queueText } from "@/lib/messaging/outbox.server";
import { runAssistant } from "@/lib/assistant.server";
import { fakeSupabase } from "./fake-supabase";
import { zonedTime } from "@/lib/messaging/core";
const now = zonedTime("2026-11-03", "10:00", "America/Chicago");
afterEach(() => vi.unstubAllGlobals());
function world() {
  return fakeSupabase({ applications: [{ id: "a1", org_id: "o1", dealership_id: "s1", job_id: "j1", candidate_id: "c1",
    phone: "+12145550101", full_name: "Fake Applicant", status: "new", ai_paused_at: null, profile: {} }],
    dealerships: [{ id: "s1", name: "ABC Motors Dallas", sms_number: "+15550000107", timezone: "America/Chicago", manager_phone: "+12145550102" }],
    jobs: [{ id: "j1", title: "Sales Consultant" }], candidates: [{ id: "c1", sms_opt_in: true }],
    messaging_settings: [{ org_id: "o1", mode: "live" }], messages: [], application_events: [], interviews: [] });
}
describe("texting ownership and sequence", () => {
  it("staff takeover persists across a candidate reply and clearing attention", async () => {
    const { client, tables } = world();
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    await takeOverTexts(client, "a1", "u1");
    const stamp = tables["applications"]?.[0]?.["ai_paused_at"];
    await client.from("applications").update({ needs_attention: null }).eq("id", "a1");
    const reply = await runAssistant(client, client, { applicationId: "a1", party: "candidate", body: "Yes, tomorrow works", source: "sms", actorId: null });
    expect(reply.delivery).toBe("paused");
    expect(tables["applications"]?.[0]?.["ai_paused_at"]).toBe(stamp);
    expect(tables["messages"]?.filter(m => m["direction"] === "out")).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("blocks an AI message queued before takeover at delivery time", async () => {
    const { client, tables } = world();
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    await queueText(client, { applicationId: "a1", party: "candidate", purpose: "assistant_reply", body: "Pick a time", now });
    await takeOverTexts(client, "a1", "u1");
    expect((await deliverDue(client, { now })).blocked).toBe(1);
    expect(tables["messages"]?.[0]?.["status"]).toBe("blocked");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("blocks manager automation during human takeover but allows staff replies", async () => {
    const { client } = world(); await takeOverTexts(client, "a1", "u1");
    expect((await queueText(client, { applicationId: "a1", party: "manager", purpose: "manager_summary", body: "Interview?", now })).status).toBe("blocked");
    expect((await queueText(client, { applicationId: "a1", party: "candidate", purpose: "staff_reply", body: "I'm handling this", now })).status).toBe("queued");
    expect(automatedText("keyword")).toBe(false);
  });
  it("requires explicit permission before screening can complete", () => {
    const initial = textingProgress({});
    expect(progressAfterReply(initial, null, true).screened).toBe(false);
    expect(progressAfterReply(initial, true, true).screened).toBe(false);
    expect(progressAfterReply({ ...initial, consent: true }, null, true).screened).toBe(true);
    expect(progressAfterReply(initial, false, true).screened).toBe(false);
  });
  it("requires both completed screening and employer pitch before manager review", () => {
    expect(readyForManager({ texting_screening_consent: true })).toBe(false);
    expect(readyForManager({ texting_screening_consent: true, texting_screening_complete: true })).toBe(false);
    expect(readyForManager({ texting_screening_consent: true, texting_screening_complete: true, texting_pitch_shared: true })).toBe(true);
  });
  it("only books staff-approved interviews at real open slots", () => {
    expect(canAiBook("new", now, [now])).toBe(false);
    expect(canAiBook("screening", now, [now])).toBe(false);
    expect(canAiBook("interview", now, [])).toBe(false);
    expect(canAiBook("interview", now + 1000, [now])).toBe(false);
    expect(canAiBook("interview", now, [now])).toBe(true);
  });
  it("marking attention handled alone cannot resume AI", () => {
    expect(humanOwnsTexts({ ai_paused_at: "2026-11-03T16:38:00Z", needs_attention: null })).toBe(true);
    expect(humanOwnsTexts({ ai_paused_at: null, needs_attention: null })).toBe(false);
  });
});