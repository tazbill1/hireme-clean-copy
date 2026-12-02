import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  staff: vi.fn(), unknown: vi.fn(), applicant: vi.fn(), keyword: vi.fn(),
  reminder: vi.fn(), resolve: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/lib/messaging/twilio.server", () => ({ publicUrl: () => "https://workwithwerk.com/api/sms/inbound", verifyTwilioRequest: async () => true }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/messaging/outbox.server", () => ({ applyKeyword: mocks.keyword }));
vi.mock("@/lib/hiring-reminders.server", () => ({ handleHiringReminderReply: mocks.reminder }));
vi.mock("@/lib/staff-sms.server", () => ({ handleStaffAskSms: mocks.staff, replyUnknownSms: mocks.unknown }));
vi.mock("@/lib/assistant.server", () => ({ runAssistant: mocks.applicant }));
vi.mock("@/lib/messaging/inbound.server", () => ({
  storeForNumber: async () => ({ id: "dallas", org_id: "abc-org" }),
  resolveSender: mocks.resolve,
  twiml: () => new Response("<Response/>"),
}));
import { Route } from "@/routes/api/sms/inbound";

async function inbound(body: string) {
  const route = Route as unknown as { server: { handlers: { POST: (args: { request: Request }) => Promise<Response> } } };
  return route.server.handlers.POST({ request: new Request("https://workwithwerk.com/api/sms/inbound", {
    method: "POST", body: new URLSearchParams({ From: "555-0101", To: "+15550000107", Body: body, MessageSid: "simulated-inbound" }),
  }) });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TWILIO_AUTH_TOKEN", "test-only");
  mocks.reminder.mockResolvedValue(false);
  mocks.staff.mockResolvedValue(true);
  mocks.resolve.mockResolvedValue({ party: "manager", applicationId: "old-thread" });
});
describe("Inbound staff Ask priority (no delivery services)", () => {
  it("answers staff before resolving an old manager/applicant thread", async () => {
    expect((await inbound("How many new applicants at Dallas this week?")).status).toBe(200);
    expect(mocks.staff).toHaveBeenCalledWith({}, expect.objectContaining({ orgId: "abc-org", from: "555-0101" }));
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.applicant).not.toHaveBeenCalled();
  });
  it("never attaches an unresolved staff number to an applicant thread", async () => {
    // handleStaffAskSms consumes both staff replies and unresolved verified staff senders.
    mocks.staff.mockResolvedValue(true);
    await inbound("YES");
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.applicant).not.toHaveBeenCalled();
  });
  it("fails closed on staff access errors", async () => {
    mocks.staff.mockRejectedValue(new Error("Access lookup failed"));
    expect((await inbound("Dallas applicants?")).status).toBe(503);
    expect(mocks.applicant).not.toHaveBeenCalled();
    expect(mocks.resolve).not.toHaveBeenCalled();
  });
  it("preserves applicant routing for nonstaff numbers", async () => {
    mocks.staff.mockResolvedValue(false);
    await inbound("When is my interview?");
    expect(mocks.resolve).toHaveBeenCalled();
    expect(mocks.applicant).toHaveBeenCalledWith({}, {}, expect.objectContaining({ applicationId: "old-thread" }));
  });
  it.each(["STOP", "1", "2", "1H", "1M", "1P", "I", "R"])("preserves priority for %s", async body => {
    await inbound(body);
    expect(mocks.staff).not.toHaveBeenCalled();
    if (["1H", "1M", "1P"].includes(body)) expect(mocks.applicant).not.toHaveBeenCalled();
    else expect(mocks.applicant).toHaveBeenCalledWith({}, {}, expect.objectContaining({ body }));
  });
  it("preserves STOP for a number without an applicant thread", async () => {
    mocks.resolve.mockResolvedValue(null);
    await inbound("STOP");
    expect(mocks.keyword).toHaveBeenCalledWith({}, expect.objectContaining({ keyword: "stop", orgId: "abc-org" }));
    expect(mocks.staff).not.toHaveBeenCalled();
  });
});