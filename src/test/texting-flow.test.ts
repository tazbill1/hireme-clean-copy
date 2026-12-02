import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";
import { runAssistant } from "@/lib/assistant.server";
import { runWorkflows, welcomeOnApply } from "@/lib/workflows/run.server";
import { zonedTime } from "@/lib/messaging/core";
const mocks = vi.hoisted(() => ({ output: {} as Record<string, unknown>, emailStaff: vi.fn(), emailApplicant: vi.fn() }));
vi.mock("ai", () => ({ Output: { object: vi.fn() }, streamText: () => ({ output: Promise.resolve(mocks.output) }) }));
vi.mock("@ai-sdk/openai", () => ({ createOpenAI: () => ({ responses: vi.fn() }) }));
vi.mock("@/lib/email/interview-staff.server", () => ({ emailInterviewStaff: mocks.emailStaff }));
vi.mock("@/lib/email/applicant.server", () => ({ emailApplicant: mocks.emailApplicant }));
vi.mock("@/lib/booking.functions", () => ({ bookingLink: async () => "https://workwithwerk.com/book/fake-token",
  loadBooking: async () => ({ slots: [Date.parse("2026-11-04T16:00:00Z")], minutes: 30, timeZone: "America/Chicago" }) }));
const now = zonedTime("2026-11-03", "10:00", "America/Chicago");
const appId = "11000000-0000-0000-0000-000000000002";
function world() {
  return fakeSupabase({ applications: [{ id: appId, org_id: "o1", full_name: "Fake Applicant", status: "new", profile: {},
    ai_paused_at: null, dealership_id: "s1", job_id: "j1", candidate_id: "c1", phone: "+12145550101" }],
    dealerships: [{ id: "s1", name: "ABC Motors Dallas", assistant_name: "Penny", timezone: "America/Chicago", address: "Demo address", manager_phone: "+12145550102", sms_number: "+15550000107" }],
    jobs: [{ id: "j1", title: "Sales Consultant", description: "Sales role" }], candidates: [{ id: "c1", sms_opt_in: true }],
    messaging_settings: [{ org_id: "o1", mode: "practice", automations: { assistant: { facts: "Paid manufacturer training." } } }],
    interviews: [], messages: [], application_events: [] });
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("LOVABLE_API_KEY", "test-only");
  mocks.output = { reply: "How much dealership experience do you have?", profile_updates: {}, rating: null,
    new_status: null, interview_start_iso: null, summary: "Applicant screened", timeline_note: null, handoff_reason: null,
    screening_consent: null, screening_complete: false };
});
describe("complete isolated applicant texting flow", () => {
  it("permission -> questions -> verified pitch -> manager link/yes -> real slot -> both confirmations and calendar row", async () => {
    const { client, tables } = world();
    await welcomeOnApply(client, appId, now);
    const candidate = (body: string) => runAssistant(client, client, { applicationId: appId, party: "candidate", body, actorId: null, source: "sms" });
    mocks.output["screening_consent"] = true;
    await candidate("Yes, you can ask me a few questions");
    expect(tables["applications"]?.[0]?.["status"]).toBe("new");
    expect((await runWorkflows(client, { now })).summaries).toBe(0);
    mocks.output["screening_consent"] = null; mocks.output["screening_complete"] = true;
    mocks.output["rating"] = 4;
    await candidate("Five years in dealership sales, available Saturday, can start next week");
    expect(tables["applications"]?.[0]?.["status"]).toBe("screening");
    expect(tables["messages"]?.some(m => String(m["body"]).includes("Paid manufacturer training."))).toBe(true);
    // Screening now prompts the manager immediately, before the scheduled runner.
    expect(tables["messages"]?.filter(m => m["purpose"] === "manager_summary")).toHaveLength(1);
    expect((await runWorkflows(client, { now })).summaries).toBe(0);
    expect(tables["messages"]?.find(m => m["purpose"] === "manager_summary")?.["body"]).toContain("https://workwithwerk.com/applicants");
    const decision = await runAssistant(client, client, { applicationId: appId, party: "manager", body: "yes", actorId: null, source: "sms" });
    expect(decision.status).toBe("interview");
    expect(tables["interviews"]).toHaveLength(0);
    expect(tables["messages"]?.find(m => m["purpose"] === "candidate_interview_invite")).toBeDefined();
    mocks.output["interview_start_iso"] = "2026-11-04T16:00:00Z";
    await candidate("Tomorrow at 10 AM works");
    expect(tables["interviews"]).toHaveLength(1);
    expect(tables["interviews"]?.[0]?.["starts_at"]).toBe("2026-11-04T16:00:00.000Z");
    expect(tables["messages"]?.filter(m => ["candidate_interview_booked", "manager_interview_booked"].includes(m["purpose"]))).toHaveLength(2);
    expect(mocks.emailStaff).toHaveBeenCalledTimes(1);
  });
  it("ignores an AI attempt to book or reject before manager approval", async () => {
    const { client, tables } = world();
    mocks.output["interview_start_iso"] = "2026-11-04T16:00:00Z"; mocks.output["new_status"] = "rejected";
    await runAssistant(client, client, { applicationId: appId, party: "candidate", body: "Can I interview tomorrow?", source: "sms", actorId: null });
    expect(tables["interviews"]).toHaveLength(0);
    expect(tables["applications"]?.[0]?.["status"]).toBe("new");
  });
});