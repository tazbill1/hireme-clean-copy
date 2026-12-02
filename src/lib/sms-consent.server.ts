import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
type DB = SupabaseClient<Database>;

/** Saves texting consent from a public form (event or store referral), like the main apply form does. */
export async function recordSmsConsent(admin: DB, orgId: string, candidateId: string, consent: boolean | undefined, phone: string | undefined, source: string) {
  const { data: c, error: readError } = await admin.from("candidates").select("sms_opt_in, phone").eq("org_id", orgId).eq("id", candidateId).maybeSingle();
  if (readError || !c) throw new Error("Couldn't save texting consent.");
  // Every application reflects THIS form, never an older checked box.
  const patch: Database["public"]["Tables"]["candidates"]["Update"] = {
    sms_opt_in: consent === true,
    sms_opt_in_at: consent === true ? new Date().toISOString() : null,
    consent_source: source,
    ...(consent === true ? { sms_opted_out_at: null } : {}),
  };
  if (!c.phone && phone?.trim()) patch.phone = phone.trim();
  const { data: saved, error } = await admin.from("candidates").update(patch).eq("org_id", orgId).eq("id", candidateId).select("id").single();
  if (error || !saved) throw new Error("Couldn't save texting consent.");
}

/** Same follow-ups as the main apply form: welcome text (consent, STOP and hours apply), the recruiter alert
 * and the confirmation email with the status link. Never throws. */
export async function afterPublicApply(admin: DB, applicationId: string) {
  try {
    const { welcomeOnApply } = await import("@/lib/workflows/run.server");
    await welcomeOnApply(admin, applicationId);
  } catch (e) { console.error("welcome text failed", e); }
  try {
    const { alertRecruiterOnApply } = await import("@/lib/routing.server");
    await alertRecruiterOnApply(admin, applicationId);
  } catch (e) { console.error("recruiter alert failed", e); }
  try {
    const { emailApplicant } = await import("@/lib/email/applicant.server");
    await emailApplicant(admin, applicationId, { kind: "confirmation" });
  } catch (e) { console.error("confirmation email failed", e); }
}
