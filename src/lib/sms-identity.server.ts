import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/** Resolve only a member of this tenant; names never grant access. */
export async function staffSmsName(db: SupabaseClient<Database>, orgId: string, userId: string) {
  const { data: member } = await db.from("org_members").select("email").eq("org_id", orgId).eq("user_id", userId).maybeSingle();
  if (!member) return "Staff member";
  const { data } = await db.auth.admin.getUserById(userId);
  const meta = data.user?.user_metadata;
  return String(meta?.["full_name"] || meta?.["name"] || member.email || "Staff member");
}