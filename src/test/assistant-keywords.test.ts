import { describe, expect, it } from "vitest";
import { runAssistant } from "@/lib/assistant.server";
import { fakeSupabase } from "./fake-supabase";

function world(mode: "practice" | "live") {
  return fakeSupabase({
    applications: [
      {
        id: "a1",
        org_id: "o1",
        dealership_id: "s1",
        job_id: "j1",
        full_name: "Marcus Lee",
        phone: "+12145550199",
        candidate_id: "c1",
        status: "screening",
        profile: {},
      },
    ],
    jobs: [{ id: "j1", title: "Tech", hiring_manager: null, hiring_manager_phone: null }],
    dealerships: [
      {
        id: "s1",
        name: "GR Ford",
        assistant_name: "Penny",
        manager_name: "Dana",
        manager_phone: "+16165550101",
        timezone: "America/Chicago",
        sms_number: "+15550000107",
      },
    ],
    candidates: [{ id: "c1", sms_opt_in: true, sms_opted_out_at: null }],
    messaging_settings: [{ org_id: "o1", mode }],
    sms_opt_outs: [],
    messages: [],
    interviews: [],
    application_events: [],
  });
}

describe("STOP from a real phone", () => {
  it("rejects practice when the organization mode is unavailable", async () => {
    const { client, tables } = world("practice");
    tables["messaging_settings"] = [];
    await expect(runAssistant(client, client, { applicationId: "a1", party: "candidate", body: "HUMAN", actorId: "u1", source: "practice" })).rejects.toThrow("only when this organization is in Demo");
    expect(tables["messages"]).toHaveLength(0);
    expect(tables["applications"]?.[0]?.["ai_paused_at"]).toBeUndefined();
  });
  it("delivers one HUMAN acknowledgment before pausing and never repeats it while paused", async () => {
    const { client, tables } = world("practice");
    const input = { applicationId: "a1", party: "candidate" as const, body: "HUMAN", actorId: "u1", source: "practice" as const };
    await runAssistant(client, client, input);
    expect(tables["applications"]?.[0]?.["ai_paused_at"]).toEqual(expect.any(String));
    expect(tables["messages"]?.filter(m => m["direction"] === "out")).toEqual([expect.objectContaining({ purpose: "assistant_reply", status: "simulated" })]);
    expect(tables["messages"]?.find(m => m["direction"] === "out")?.["body"]).toBe(
      "Got it! I've let our hiring team at GR Ford know you'd like to talk to a person. They respond during normal business hours, and it may take a little time, so thanks for your patience. Reply STOP to opt out.",
    );
    await runAssistant(client, client, input);
    expect(tables["messages"]?.filter(m => m["direction"] === "out")).toHaveLength(1);
  });
  it("rejects both practice parties in Live before recording or processing anything", async () => {
    for (const party of ["candidate", "manager"] as const) {
      const { client, tables } = world("live");
      await expect(runAssistant(client, client, { applicationId: "a1", party, body: "STOP", actorId: "u1", source: "practice" })).rejects.toThrow("only when this organization is in Demo");
      expect(tables["messages"]).toHaveLength(0);
      expect(tables["sms_opt_outs"]).toHaveLength(0);
      expect(tables["application_events"]).toHaveLength(0);
    }
  });
  it("live: records the opt-out and lets Twilio send the confirmation (no second reply)", async () => {
    const { client, tables } = world("live");
    const r = await runAssistant(client, client, {
      applicationId: "a1",
      party: "candidate",
      body: "STOP",
      actorId: null,
      source: "sms",
      inbound: { from: "+12145550199", to: "+15550000107", providerMessageId: "SM1" },
    });
    expect(r.keyword).toBe("stop");
    expect(r.delivery).toBe("carrier");
    expect(tables["sms_opt_outs"]).toHaveLength(1);
    expect(tables["messages"]!.filter((m) => m["direction"] === "out")).toHaveLength(0);
  });

  it("practice: shows the confirmation in the thread", async () => {
    const { client, tables } = world("practice");
    await runAssistant(client, client, {
      applicationId: "a1",
      party: "candidate",
      body: "STOP",
      actorId: "u1",
      source: "practice",
    });
    const out = tables["messages"]!.filter((m) => m["direction"] === "out");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ purpose: "keyword", status: "simulated" });
  });
});

describe("plain-language opt-out", () => {
  it("live: records the opt-out and sends our own confirmation (Twilio doesn't catch it)", async () => {
    const { client, tables } = world("live");
    const r = await runAssistant(client, client, {
      applicationId: "a1",
      party: "candidate",
      body: "Please stop texting me",
      actorId: null,
      source: "sms",
      inbound: { from: "+12145550199", to: "+15550000107", providerMessageId: "SM2" },
    });
    expect(r.keyword).toBe("stop");
    expect(tables["sms_opt_outs"]).toHaveLength(1);
    const out = tables["messages"]!.filter((m) => m["direction"] === "out");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ purpose: "keyword" });
    expect(String(out[0]!["body"])).toContain("unsubscribed");
  });
});
