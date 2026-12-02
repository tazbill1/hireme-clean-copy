import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

type DB = SupabaseClient<Database>;
export type StaffSmsSender =
  | { kind: "not_staff" }
  | { kind: "unresolved" }
  | { kind: "staff"; userId: string };

/** Resolve within this org and current mode before considering applicant history. */
export async function resolveStaffSmsSender(db: DB, orgId: string, phone: string): Promise<StaffSmsSender> {
  const { data: members, error: memberError } = await db.from("org_members")
    .select("user_id,sms_verification_mode")
    .eq("org_id", orgId).eq("sms_verified_phone", phone)
    .eq("sms_phone_verified", true).eq("ask_by_text_enabled", true);
  if (memberError) throw new Error("Couldn't check staff texting access.");
  if (!members?.length) return { kind: "not_staff" };

  const { data: settings, error: settingsError } = await db.from("messaging_settings")
    .select("mode").eq("org_id", orgId).single();
  if (settingsError || !settings) throw new Error("Texting isn't configured.");
  const candidates = members.filter(member => settings.mode === "practice" || member.sms_verification_mode === "live");
  const eligible = await Promise.all(candidates.map(async member => {
    const { data, error } = await db.rpc("staff_sms_eligible", { _org: orgId, _uid: member.user_id });
    if (error) throw new Error("Couldn't check staff texting access.");
    return data ? member.user_id : null;
  }));
  const users = eligible.filter((id): id is string => id !== null);
  const userId = users.length === 1 ? users[0] : undefined;
  // A recognized staff number must never fall back to an old applicant/manager thread.
  return userId ? { kind: "staff", userId } : { kind: "unresolved" };
}