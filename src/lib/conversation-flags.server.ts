import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { cleanFlags, flagAlertMessage, flagAlertRecipients } from "@/lib/conversation-flags";

/** Save new flags on the applicant's message and alert the assigned recruiter (or HR when none) in the app only (no texts or emails). */
export async function recordConversationFlags(admin: SupabaseClient<Database>, orgId: string, appId: string, messageId: string, raw: readonly string[]) {
  const reasons = cleanFlags(raw);
  if (!reasons.length) return;
  try {
    const { data: saved } = await admin.from("conversation_flags")
      .upsert(reasons.map((reason) => ({ org_id: orgId, application_id: appId, message_id: messageId, reason })), { onConflict: "message_id,reason", ignoreDuplicates: true })
      .select("reason");
    if (!saved?.length) return;
    const { data: app } = await admin.from("applications").select("full_name,dealership_id,assigned_recruiter").eq("id", appId).eq("org_id", orgId).single();
    if (!app) return;
    const { data: hr } = await admin.from("org_members").select("user_id").eq("org_id", orgId).in("role", ["recruiter", "group_admin"]);
    const hrIds = (hr ?? []).map((m) => m.user_id);
    const allowed = new Set<string>();
    for (const uid of new Set([app.assigned_recruiter, ...hrIds].filter((u): u is string => !!u))) {
      const { data: ok } = await admin.rpc("can_access_application", { _app: appId, _uid: uid });
      if (ok) allowed.add(uid);
    }
    const to = flagAlertRecipients(app.assigned_recruiter, (u) => allowed.has(u), hrIds);
    if (!to.length) return;
    const message = flagAlertMessage(app.full_name, cleanFlags(saved.map((r) => r.reason)));
    await admin.from("notifications").insert(to.map((uid) => ({ org_id: orgId, store_id: app.dealership_id, recipient_id: uid, application_id: appId, type: "conversation_flag", message })));
  } catch {
    console.error("Conversation flag needs review", messageId);
  }
}
