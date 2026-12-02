import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";

const mocks = vi.hoisted(() => ({
  token: vi.fn(), queue: vi.fn(), deliver: vi.fn(), access: vi.fn(),
  db: null as unknown,
}));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (fn: unknown) => fn };
  return builder;
} }));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => new Request("https://workwithwerk.com") }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ get supabaseAdmin() { return mocks.db; } }));
vi.mock("@/lib/offers-token.server", () => ({ bookToken: mocks.token }));
vi.mock("@/lib/email/provider.server", () => ({ appBaseUrl: () => "https://workwithwerk.com" }));
vi.mock("@/lib/messaging/outbox.server", () => ({ queueText: mocks.queue, deliverDue: mocks.deliver,
  loadSettings: async () => ({ automations: {} }) }));
import { sendBookingLink } from "@/lib/booking.functions";

const send = sendBookingLink as unknown as (args: unknown) => Promise<{ link: string; note: string | null }>;
function world(status: string) {
  const db = fakeSupabase({ applications: [{ id: "a1", status, org_id: "o1", dealership_id: "s1", full_name: "Fake Applicant" }],
    dealerships: [{ id: "s1", name: "ABC Motors Dallas" }] });
  mocks.db = db.client;
  return { ...db, context: { userId: "staff", supabase: { from: db.client.from, rpc: mocks.access } } };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ data: true });
  mocks.token.mockResolvedValue("fake-book-token");
  mocks.queue.mockResolvedValue({ id: "message1", status: "queued" });
});
describe("staff booking-link approval", () => {
  it.each(["new", "screening"])("sends from earlier open stage %s without changing the stage", async status => {
    const { context, tables } = world(status);
    await send({ data: { applicationId: "a1" }, context });
    expect(mocks.queue).toHaveBeenCalled();
    expect(tables["applications"]?.[0]?.["status"]).toBe(status);
  });
  it.each(["other_location", "hiring_event", "offer"])("rejects %s before token generation or queueing", async status => {
    const { context, tables } = world(status);
    await expect(send({ data: { applicationId: "a1" }, context })).rejects.toThrow("Booking links can only be sent");
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.queue).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(tables["applications"]?.[0]?.["status"]).toBe(status);
  });
  it.each(["hired", "unqualified", "rejected", "do_not_hire"])("rejects closed %s without texts", async status => {
    const { context } = world(status);
    await expect(send({ data: { applicationId: "a1" }, context })).rejects.toThrow("request is closed");
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.queue).not.toHaveBeenCalled();
  });
  it("queues the approved applicant link through the existing outbox", async () => {
    const { context, tables } = world("interview");
    const result = await send({ data: { applicationId: "a1" }, context });
    expect(result.link).toBe("https://workwithwerk.com/book/fake-book-token");
    expect(mocks.queue).toHaveBeenCalledWith(mocks.db, expect.objectContaining({ applicationId: "a1", purpose: "candidate_booking_link", body: expect.stringContaining(result.link) }));
    expect(mocks.deliver).toHaveBeenCalledWith(mocks.db, { ids: ["message1"] });
    expect(tables["applications"]?.[0]?.["status"]).toBe("interview");
  });
  it("rejects inaccessible applicants before any token or text", async () => {
    const { context } = world("interview");
    mocks.access.mockResolvedValue({ data: false });
    await expect(send({ data: { applicationId: "a1" }, context })).rejects.toThrow("don't have access");
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.queue).not.toHaveBeenCalled();
  });
  it("fails closed if the RLS read returns no applicant", async () => {
    const { context } = world("interview");
    await expect(send({ data: { applicationId: "missing" }, context })).rejects.toThrow("Applicant not found");
    expect(mocks.queue).not.toHaveBeenCalled();
  });
  it("preserves blocked-text handling without delivery", async () => {
    const { context } = world("interview");
    mocks.queue.mockResolvedValue({ status: "blocked", error: "Opted out" });
    expect((await send({ data: { applicationId: "a1" }, context })).note).toBe("Text not sent: Opted out");
    expect(mocks.deliver).not.toHaveBeenCalled();
  });
});