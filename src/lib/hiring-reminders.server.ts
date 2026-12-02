import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { queueText, deliverDue } from "@/lib/messaging/outbox.server";
import { fetchAll } from "@/lib/fetch-all";
import { staffSmsName } from "@/lib/sms-identity.server";

type DB = SupabaseClient<Database>;

/** Existing workflow clock wakes this runner; the SQL claim allows one digest per local day. */
export async function runHiringReminders(db: DB, opts: { orgId?: string; now?: number } = {}) {
  const now = opts.now ?? Date.now();
  const members = await fetchAll<{ org_id: string; user_id: string }>((from, to) => {
    let query = db.from("org_members").select("org_id,user_id").order("org_id").order("user_id").range(from,to);
    if (opts.orgId) query = query.eq("org_id", opts.orgId);
    return query;
  });
  let processed = 0;
  for (const member of members ?? []) {
    const { data: id, error: claimError } = await db.rpc("claim_hiring_reminder", { _org: member.org_id, _uid: member.user_id, _now: new Date(now).toISOString() });
    if (claimError) { console.error("Hiring reminder claim failed", claimError.message); continue; }
    if (!id) continue;
    const { data: digest } = await db.from("hiring_reminder_texts").select("*").eq("org_id", member.org_id).eq("id", id).single();
    const { data: item } = await db.from("hiring_reminder_items").select("application_id").eq("org_id", member.org_id).eq("reminder_id", id).order("position").limit(1).maybeSingle();
    if (!digest || !item) continue;
    try {
      const row = await queueText(db, { applicationId: item.application_id, party: "manager", body: digest.body, to: digest.to_phone, purpose: "hiring_reminder", hiringReminderId: id, recipientName: await staffSmsName(db, member.org_id, member.user_id), now });
      await db.from("hiring_reminder_texts").update({ message_id: row.id, status: row.status }).eq("org_id", member.org_id).eq("id", id);
      if (row.status === "queued" && row.scheduled_for && Date.parse(row.scheduled_for) <= now) await deliverDue(db, { ids: [row.id], now });
      processed++;
    } catch (e) {
      await db.from("hiring_reminder_texts").update({ status: "failed" }).eq("org_id", member.org_id).eq("id", id);
      console.error("Hiring reminder failed", e instanceof Error ? e.message : "Unknown error");
    }
  }
  return { hiringReminders: processed };
}

/** Called only after provider signature verification, before normal applicant/manager routing. */
export async function handleHiringReminderReply(db: DB, input: { orgId: string; from: string; to: string; body: string; providerId: string }) {
  const { data, error } = await db.rpc("apply_hiring_reminder_reply", { _org: input.orgId, _from: input.from, _to: input.to, _body: input.body, _provider: input.providerId });
  if (error) throw new Error(error.message);
  return data;
}