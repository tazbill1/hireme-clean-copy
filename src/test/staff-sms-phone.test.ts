import { beforeEach, describe, expect, it, vi } from "vitest";
import { staffPhoneInput } from "@/lib/staff-sms-phone";

const mock = vi.hoisted(() => ({ member: { id: "membership", phone: null as string | null }, allowed: true, filters: [] as unknown[][], update: vi.fn(), result: { data: { phone: "+12025550198" } as {phone:string}|null, error: null as unknown } }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (fn: unknown) => fn }; return builder;
} }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: () => {
  const builder = { update: (value: unknown) => { mock.update(value); return builder; }, eq: (...args: unknown[]) => { mock.filters.push(args); return builder; }, select: () => builder, single: async () => mock.result }; return builder;
} } }));
import { saveMyStaffPhone } from "@/lib/staff-sms.functions";
const orgId = "200d55e0-bd51-48d5-8717-f6af356fc75f";
const call = () => (saveMyStaffPhone as unknown as (args: unknown) => Promise<unknown>)({
  data: staffPhoneInput.parse({ orgId, phone: "202-555-0198" }),
  context: { userId: "signed-in-manager", supabase: { from: () => {
    const builder = { select: () => builder, eq: (...args: unknown[]) => { mock.filters.push(args); return builder; }, single: async () => ({ data: mock.allowed ? mock.member : null, error: mock.allowed ? null : new Error("denied") }) }; return builder;
  } } },
});
beforeEach(() => { mock.allowed = true; mock.member = { id: "membership", phone: null }; mock.filters = []; mock.update.mockReset(); mock.result = { data: { phone: "+12025550198" }, error: null }; });
describe("Own staff phone save", () => {
  it.each(["2025550198", "(202) 555-0198", "+1 202.555.0198"])("saves valid US number %s in canonical form", phone => {
    expect(staffPhoneInput.parse({ orgId, phone }).phone).toBe("+12025550198");
  });
  it.each(["", "123", "+44 7700 900123", "102-555-0198", "555-0107", "phone 2025550198"])("rejects invalid US number %s", phone => {
    expect(staffPhoneInput.safeParse({ orgId, phone }).success).toBe(false);
  });
  it("rejects caller-supplied target user or verification fields", () => {
    expect(staffPhoneInput.safeParse({ orgId, phone: "2025550198", userId: "other-user" }).success).toBe(false);
    expect(staffPhoneInput.safeParse({ orgId, phone: "2025550198", sms_phone_verified: true }).success).toBe(false);
  });
  it("allows a non-admin own-member save without a client UPDATE", async () => {
    await expect(call()).resolves.toEqual({ phone: "+12025550198" });
    expect(mock.update).toHaveBeenCalledWith({ phone: "+12025550198" });
    expect(mock.filters).toEqual([["org_id", orgId], ["user_id", "signed-in-manager"], ["id", "membership"], ["org_id", orgId], ["user_id", "signed-in-manager"]]);
  });
  it("refuses another org or missing own membership before the privileged save", async () => {
    mock.allowed = false; await expect(call()).rejects.toThrow("Your staff profile wasn't found."); expect(mock.update).not.toHaveBeenCalled();
  });
  it("preserves verification when the same canonical number is saved", async () => {
    mock.member.phone = "(202) 555-0198"; await expect(call()).resolves.toEqual({ phone: "(202) 555-0198" }); expect(mock.update).not.toHaveBeenCalled();
  });
  it("does not report success without reading back the saved number", async () => {
    mock.result.data = null; await expect(call()).rejects.toThrow("Couldn't save");
  });
});