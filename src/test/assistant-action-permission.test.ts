import { describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";
import { proposeAssistantAction } from "@/lib/assistant-actions.server";

describe("Ask proposal permission refusal", () => {
  it("refuses an unauthorized action plainly before creating a proposal", async () => {
    const { client, tables } = fakeSupabase({
      applications: [{ id: "11111111-1111-4111-8111-111111111111", org_id: "abc-qa", full_name: "QA Applicant", dealership_id: "qa-store", status: "new", archived_at: null, merged_into_id: null }],
      dealerships: [{ id: "qa-store", org_id: "abc-qa" }],
      assistant_actions: [],
    });
    client.rpc = vi.fn().mockResolvedValue({ data: false, error: null });
    await expect(proposeAssistantAction(client, "abc-qa", "qa-user", {
      kind: "note", appId: "11111111-1111-4111-8111-111111111111", name: "QA Applicant", text: "Must not be saved",
    })).rejects.toThrow("Your role doesn't allow this action for this applicant.");
    expect(tables["assistant_actions"]).toHaveLength(0);
    expect(tables["applications"]?.[0]?.["notes"]).toBeUndefined();
  });
});