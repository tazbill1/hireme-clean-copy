import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
const send = vi.hoisted(() => vi.fn(async () => ({ providerMessageId: "mock-only" })));
vi.mock("@/lib/messaging/twilio.server", () => ({ sendTwilio: send }));
import { deliverServiceSms } from "@/lib/staff-sms-outbox.server";

function fixture(options: { hour?: number; optOut?: boolean; changedPhone?: boolean; askOff?: boolean; mode?: string; access?: boolean; intro?: boolean } = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`2026-11-13T${String(options.hour ?? 15).padStart(2, "0")}:00:00Z`));
  const row = { id: "intro-id", org_id: "org", store_id: "store", user_id: "user", to_phone: "+12025550198", body: "Penny intro", purpose: "staff_ask", mode: options.mode ?? "live", is_staff_intro: options.intro ?? true, status: "queued" };
  const tables: Record<string, unknown> = {
    sms_service_outbox: [row],
    messaging_settings: { mode: options.mode ?? "live", send_start: "08:00", send_end: "18:00", send_days: [1, 2, 3, 4, 5, 6] },
    dealerships: { sms_number: "+12025550196", timezone: "America/Chicago" },
    sms_opt_outs: options.optOut ? { id: "stop" } : null,
    org_members: { phone: options.changedPhone ? "+12025550199" : row.to_phone, sms_phone_verified: true, ask_by_text_enabled: !options.askOff, sms_verified_phone: row.to_phone, sms_verification_mode: "live" },
  };
  const changes: Record<string, unknown>[] = [];
  const db = {
    rpc: async () => ({ data: options.access ?? true, error: null }),
    from(table: string) {
      let update: Record<string, unknown> | undefined;
      const chain = {
        select: () => chain, eq: () => chain, in: () => chain, order: () => chain, limit: () => chain,
        update: (value: Record<string, unknown>) => { update = value; changes.push(value); return chain; },
        single: async () => ({ data: tables[table] }),
        maybeSingle: async () => ({ data: update ? { id: row.id } : tables[table] }),
        then: (resolve: (value: unknown) => void) => resolve({ data: update ? null : tables[table] }),
      };
      return chain;
    },
  } as unknown as SupabaseClient<Database>;
  return { db, changes };
}
afterEach(() => { vi.useRealTimers(); send.mockClear(); });
describe("Staff introduction delivery with mocked carrier", () => {
  it("holds the intro outside store texting hours", async () => {
    const { db, changes } = fixture({ hour: 2 });
    await deliverServiceSms(db);
    expect(send).not.toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ status: "queued" });
  });
  it("sends once from the store number inside the window", async () => {
    const { db, changes } = fixture();
    await deliverServiceSms(db);
    expect(send).toHaveBeenCalledExactlyOnceWith({ to: "+12025550198", from: "+12025550196", body: "Penny intro" });
    expect(changes.at(-1)).toMatchObject({ status: "sent", delivery_label: "Sent", provider_id: "mock-only" });
  });
  it.each([{ optOut: true }, { changedPhone: true }, { askOff: true }, { access: false }])("blocks changed consent, identity or access: %j", async (options) => {
    const { db, changes } = fixture(options);
    await deliverServiceSms(db);
    expect(send).not.toHaveBeenCalled();
    expect(changes.at(-1)?.["status"]).toBe("blocked");
  });
  it("Demo never calls the carrier", async () => {
    const { db, changes } = fixture({ mode: "practice" });
    await deliverServiceSms(db);
    expect(send).not.toHaveBeenCalled();
    expect(changes.at(-1)).toMatchObject({ status: "simulated", delivery_label: "Sent (demo)" });
  });
  it("leaves regular staff replies outside the window unchanged", async () => {
    const { db } = fixture({ hour: 2, intro: false });
    await deliverServiceSms(db);
    expect(send).toHaveBeenCalledOnce();
  });
});