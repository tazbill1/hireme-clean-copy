import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { resolveStaffSmsSender } from "@/lib/staff-sms-routing.server";

function fixture(mode: string, members: { user_id: string; sms_verification_mode: string }[], allowed?: string[]) {
  const filters: unknown[][] = [];
  const from = vi.fn((table: string) => {
    const result = { data: table === "org_members" ? members : { mode }, error: null };
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn((...args: unknown[]) => { filters.push([table, ...args]); return query; }),
      single: vi.fn(async () => result),
      then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
    };
    return query;
  });
  const rpc = vi.fn(async (_name: string, args: { _uid: string }) => ({ data: !allowed || allowed.includes(args._uid), error: null }));
  return { db: { from, rpc } as unknown as SupabaseClient<Database>, rpc, filters };
}
const demo = { user_id: "demo-user", sms_verification_mode: "practice" };
const live = { user_id: "live-user", sms_verification_mode: "live" };
const phone = "555-0101";
const org = "abc-org";

describe("Staff inbound number resolution", () => {
  it("selects the Live-verified user despite a duplicate Demo-verified number", async () => {
    const f = fixture("live", [demo, live]);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "staff", userId: "live-user" });
    expect(f.rpc).toHaveBeenCalledExactlyOnceWith("staff_sms_eligible", { _org: org, _uid: "live-user" });
  });
  it("allows a uniquely eligible Demo-verified user in Demo", async () => {
    const f = fixture("practice", [demo]);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "staff", userId: "demo-user" });
  });
  it.each(["practice", "live"])("does not guess between equally eligible members in %s", async mode => {
    const f = fixture(mode, [live, { ...live, user_id: "another-live-user" }]);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "unresolved" });
  });
  it("does not prefer Live over an equally eligible Demo member in Demo", async () => {
    const f = fixture("practice", [demo, live]);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "unresolved" });
  });
  it("does not fall back to an applicant when only Demo verification exists in Live", async () => {
    const f = fixture("live", [demo]);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "unresolved" });
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it("checks current phone and opt-out eligibility before choosing among duplicates", async () => {
    const f = fixture("practice", [demo, live], ["demo-user"]);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "staff", userId: "demo-user" });
  });
  it("keeps a recognized but opted-out staff number away from applicant history", async () => {
    const f = fixture("practice", [demo], []);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "unresolved" });
  });
  it("allows nonstaff numbers to use existing applicant routing", async () => {
    const f = fixture("live", []);
    expect(await resolveStaffSmsSender(f.db, org, phone)).toEqual({ kind: "not_staff" });
  });
  it("scopes verification, mode and permission reads to the receiving org", async () => {
    const f = fixture("practice", [demo]);
    await resolveStaffSmsSender(f.db, org, phone);
    expect(f.filters).toEqual(expect.arrayContaining([
      ["org_members", "org_id", org], ["org_members", "sms_verified_phone", phone],
      ["org_members", "sms_phone_verified", true], ["org_members", "ask_by_text_enabled", true],
      ["messaging_settings", "org_id", org],
    ]));
    expect(f.rpc).toHaveBeenCalledWith("staff_sms_eligible", { _org: org, _uid: "demo-user" });
  });
});