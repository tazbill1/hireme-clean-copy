import { describe, expect, it, vi } from "vitest";

// Capture what would be queued instead of touching the real outbox.
const { queueEmail } = vi.hoisted(() => ({
  queueEmail: vi.fn(async (_sb: unknown, args: { subject: string; body: string }) => ({ id: "m1", status: "skipped", ...args })),
}));
vi.mock("@/lib/email/outbox.server", () => ({ queueEmail }));
vi.mock("@/lib/email/provider.server", () => ({ appBaseUrl: () => "https://x" }));

import { emailApplicant } from "@/lib/email/applicant.server";

/** Minimal fake supabase client: applications row + store_videos rows, everything else empty. */
function fakeSb(videos: { store_id: string | null; enabled: boolean }[]) {
  const rows: Record<string, unknown> = {
    applications: { id: "a1", full_name: "Sam Tester", job_id: "j1", dealership_id: "s1", status_token: "tok", needs_attention: null, org_id: "o1" },
    jobs: { title: "Technician" },
    dealerships: { name: "ABC Motors", assistant_name: "Penny", timezone: "America/Chicago" },
  };
  return {
    from(table: string) {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: table === "messages" ? null : (rows[table] ?? null) }),
        single: async () => ({ data: rows[table] ?? null }),
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: table === "store_videos" ? videos.map((v) => ({ ...v, kind: "thank_you", storage_path: "o1/s1/v.mp4" })) : [], error: null }),
      };
      return q;
    },
  } as never;
}

describe("confirmation email thank-you video wiring", () => {
  it("adds the /v/ page link when the store has a thank-you video switched on", async () => {
    queueEmail.mockClear();
    await emailApplicant(fakeSb([{ store_id: null, enabled: true }]), "a1", { kind: "confirmation" });
    expect(queueEmail).toHaveBeenCalledOnce();
    const body = queueEmail.mock.calls[0]?.[1].body ?? "";
    expect(body).toContain("Watch a quick thank-you video from the team: https://x/v/tok");
  });
  it("leaves the email unchanged when no video is switched on", async () => {
    queueEmail.mockClear();
    await emailApplicant(fakeSb([{ store_id: null, enabled: false }]), "a1", { kind: "confirmation" });
    expect(queueEmail).toHaveBeenCalledOnce();
    const body = queueEmail.mock.calls[0]?.[1].body ?? "";
    expect(body).not.toContain("thank-you video");
  });
});
