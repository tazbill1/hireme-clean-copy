import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";
const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => ({
  inputValidator: (validate: (input: unknown) => unknown) => ({ handler: (handler: (arg: { data: unknown }) => unknown) => async (arg: { data: unknown }) => handler({ data: validate(arg.data) }) }),
}) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => state.client }));
vi.mock("@/integrations/supabase/client.server", () => ({ get supabaseAdmin() { return state.client; } }));
vi.mock("@/lib/routing.server", () => ({ alertRecruiterOnApply: vi.fn() }));
vi.mock("@/lib/email/applicant.server", () => ({ emailApplicant: vi.fn() }));
import { submitApplication, submitEventApplication, submitStoreReferral } from "@/lib/public.functions";
const job = "10000000-0000-4000-8000-000000000001";
const org = "10000000-0000-4000-8000-000000000002";
const candidate = "10000000-0000-4000-8000-000000000003";
beforeEach(() => { state.client = null; });
describe("public apply server validation", () => {
  const base = { fullName: "QA Consent Applicant", email: "qa-consent@example.com", phone: "+12145550191", resumeFileName: "resume.webp", smsConsent: false };
  it.each(["webp", "exe", "gif", "svg"])("rejects %s before writing on all three public apply paths", async (extension) => {
    const args = { ...base, resumeFileName: `resume.${extension}` };
    await expect(submitApplication({ data: { ...args, jobId: job } })).rejects.toThrow();
    await expect(submitEventApplication({ data: { ...args, code: "QAEVENT", storeId: job, department: "Service", linkedinUrl: "", website: "" } })).rejects.toThrow();
    await expect(submitStoreReferral({ data: { ...args, token: job, jobId: job, referredBy: "QA Employee", website: "" } })).rejects.toThrow();
  });
  it("the actual repeat-apply handler saves unchecked consent and blocks the welcome", async () => {
    const world = fakeSupabase({
      jobs: [{ id: job, org_id: org, dealership_id: "store", status: "open", questions: [], title: "Technician" }],
      dealerships: [{ id: "store", org_id: org, name: "QA Store", assistant_name: "Penny", timezone: "America/Chicago", sms_number: "+12145550190" }],
      candidates: [{ id: candidate, org_id: org, email: base.email, phone: base.phone, sms_opt_in: true }], applications: [], messages: [],
    });
    state.client = world.client;
    await submitApplication({ data: { fullName: base.fullName, email: base.email, phone: base.phone, smsConsent: false, jobId: job } });
    expect(world.tables["candidates"]?.[0]?.["sms_opt_in"]).toBe(false);
    expect(world.tables["applications"]?.[0]?.["profile"]).toEqual({ sms_consent: false });
    expect(world.tables["messages"]?.[0]?.["status"]).toBe("blocked");
  });
});