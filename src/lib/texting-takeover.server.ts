import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
export async function takeOverTexts(db: SupabaseClient<Database>, applicationId: string, actorId: string) {
  const { data: app, error } = await db.from("applications").select("org_id, ai_paused_at").eq("id", applicationId).single();
  if (error || !app) throw new Error("Applicant not found.");
  const { data: saved, error: saveError } = await db.from("applications")
    .update({ ai_paused_at: app.ai_paused_at ?? new Date().toISOString() })
    .eq("id", applicationId).eq("org_id", app.org_id).select("id").single();
  if (saveError || !saved) throw new Error("Couldn't pause the assistant. Your text wasn't sent.");
  if (!app.ai_paused_at) await db.from("application_events").insert({ org_id: app.org_id,
    application_id: applicationId, kind: "assistant", actor_id: actorId,
    message: "A team member took over the texts (assistant paused)" });
}