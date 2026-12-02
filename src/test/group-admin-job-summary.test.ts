import { describe, expect, it, vi } from "vitest";
import { promptManager } from "@/lib/workflows/run.server";
import { fakeSupabase } from "./fake-supabase";

describe("group admin hiring-manager screening summary", () => {
  it("uses the saved job phone for a group-admin assignment in Demo", async () => {
    const app = "12000000-0000-0000-0000-000000000001";
    const { client, tables } = fakeSupabase({
      applications: [{ id: app, org_id: "abc", dealership_id: "dallas", job_id: "sales", full_name: "QA Summary", status: "screening", created_at: "2026-11-12T00:00:00Z", ai_summary: "Completed screening.", rating: 4 }],
      dealerships: [{ id: "dallas", org_id: "abc", name: "ABC Motors Dallas", assistant_name: "Penny", timezone: "America/Chicago", sms_number: "+12025550198", manager_name: "Store manager", manager_phone: "+12025550197" }],
      jobs: [{ id: "sales", org_id: "abc", title: "Sales Consultant", hiring_manager_user_id: "group-admin", hiring_manager: "Staff Member", hiring_manager_phone: "555-0101" }],
      messaging_settings: [{ org_id: "abc", mode: "practice" }],
      messages: [], sms_opt_outs: [], interviews: [], retention_checkins: [], application_events: [],
    });
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-13T18:00:00Z"));
    try { await promptManager(client, app); } finally { clock.mockRestore(); }
    expect(tables["messages"]).toHaveLength(1);
    expect(tables["messages"]?.[0]).toMatchObject({ party: "manager", purpose: "manager_summary", to_phone: "555-0101", status: "simulated" });
    expect(tables["messages"]?.[0]?.["body"]).toContain("Reply 1 to interview, 2 to pass");
  });
});