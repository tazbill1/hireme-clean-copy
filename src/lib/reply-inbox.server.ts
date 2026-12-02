import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { queueText, deliverDue } from "@/lib/messaging/outbox.server";
import { toE164 } from "@/lib/messaging/core";
import { appBaseUrl } from "@/lib/email/provider.server";

type DB = SupabaseClient<Database>;

/** Alert only the saved recruiter, never broadcast a private reply to other stores. */
export async function alertApplicantReply(admin: DB, appId: string, messageId: string, reason: string) {
  const { data: app } = await admin.from("applications").select("id,org_id,dealership_id,full_name,assigned_recruiter").eq("id", appId).single();
  if (!app?.assigned_recruiter) return;
  const { data: allowed } = await admin.rpc("can_access_application", { _app: app.id, _uid: app.assigned_recruiter });
  const { data: member } = await admin.from("org_members").select("phone").eq("org_id", app.org_id).eq("user_id", app.assigned_recruiter).maybeSingle();
  if (!allowed || !member) return;
  const { data: claimed, error: claimError } = await admin.rpc("claim_reply_alert", { _org: app.org_id, _app: app.id, _message: messageId });
  if (claimError) throw new Error("Couldn't claim the reply alert.");
  if (!claimed) return;
  const message = `${app.full_name}: ${reason}. Open the conversation in hireme.`;
  const { error } = await admin.from("notifications").insert({ org_id: app.org_id, store_id: app.dealership_id, recipient_id: app.assigned_recruiter, application_id: app.id, type: "applicant_reply", message });
  if (error) throw new Error("Couldn't record the recruiter alert.");
  const phone = toE164(member.phone);
  // No number means no text, not a fallback to a different person.
  if (!phone) return;
  const row = await queueText(admin, { applicationId: app.id, party: "manager", purpose: "recruiter_reply_alert", to: phone, body: `hireme by WerkandMe: ${message} ${appBaseUrl()}/applicants?applicant=${app.id}&tab=messages` });
  if (row.status === "queued" && row.scheduled_for && Date.parse(row.scheduled_for) <= Date.now()) await deliverDue(admin, { ids: [row.id] });
}