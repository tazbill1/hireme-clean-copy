import { describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";
import { alertApplicantReply } from "@/lib/reply-inbox.server";
vi.mock("@/lib/messaging/outbox.server", () => ({ queueText: vi.fn(async () => ({ id: "m1", status: "queued", scheduled_for: "2030-01-01T00:00:00Z" })), deliverDue: vi.fn() }));
import { queueText, deliverDue } from "@/lib/messaging/outbox.server";
describe("Recruiter-only reply alerts", () => {
  it("queues to the assigned recruiter and respects the future texting window", async () => {
    const { client, tables } = fakeSupabase({ applications: [{ id: "a1", org_id: "abc", dealership_id: "s1", full_name: "QA Applicant", assigned_recruiter: "u1" }], org_members: [{ org_id: "abc", user_id: "u1", phone: "+12025550180" }] });
    client.rpc = vi.fn(async () => ({ data: true }));
    await alertApplicantReply(client, "a1", "in1", "Asked about pay");
    expect(tables["notifications"]?.[0]?.["recipient_id"]).toBe("u1");
    expect(queueText).toHaveBeenCalledWith(client, expect.objectContaining({ to: "+12025550180", party: "manager", purpose: "recruiter_reply_alert" }));
    expect(deliverDue).not.toHaveBeenCalled();
  });
  it("does not alert a member who lost applicant access", async () => {
    vi.mocked(queueText).mockClear();
    const { client, tables } = fakeSupabase({ applications: [{ id: "a1", org_id: "abc", assigned_recruiter: "u1" }], org_members: [{ org_id: "abc", user_id: "u1", phone: "+12025550180" }] });
    client.rpc = vi.fn(async () => ({ data: false }));
    await alertApplicantReply(client, "a1", "in1", "Asked about pay");
    expect(tables["notifications"] ?? []).toHaveLength(0); expect(queueText).not.toHaveBeenCalled();
  });
});