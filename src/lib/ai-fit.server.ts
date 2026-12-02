import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FIT_SYSTEM_PROMPT, aiScreeningFrom, automaticScreeningAllowed, buildFitEvidence, fitBasis, fitIsStale, fitOutputSchema,
  fitUserPrompt, levelOf, parseRequirements, savedFit, screeningSince, toSavedFit, type AiScreening,
} from "@/lib/ai-fit";
import { savedResume } from "@/lib/resume-profile";

/** Stages worth screening: people still being considered. */
export const FIT_STAGES = ["new", "screening", "interview", "interview_complete"] as const;

export type FitMode = "automatic" | "manual";
export type FitOutcome = { outcome: "checked" | "current" | "failed" | "off" | "no_required"; message?: string };
type ModelCall = (system: string, prompt: string) => Promise<unknown>;

export const SCREENING_OFF_MESSAGE = "AI applicant screening is off for this store.";

/** Reads the per-store switch with the server's own client; any error means OFF. */
async function defaultLoadScreening(orgId: string): Promise<AiScreening> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.from("messaging_settings").select("automations").eq("org_id", orgId).maybeSingle();
    if (error) return { stores: {} };
    return aiScreeningFrom(data?.automations);
  } catch { return { stores: {} }; }
}

async function defaultModel(system: string, prompt: string): Promise<unknown> {
  const { streamText, Output } = await import("ai");
  const { lovableProvider, LOVABLE_MODEL, LOVABLE_OPTS } = await import("@/lib/assistant.server");
  const p = await lovableProvider();
  const result = streamText({
    model: p.responses(LOVABLE_MODEL) as any,
    system,
    messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
    output: Output.object({ schema: fitOutputSchema }),
    providerOptions: LOVABLE_OPTS,
  });
  return await result.output;
}

/**
 * Screens one applicant against the REQUIRED requirements on their posting and writes applications.ai_fit.
 * The store switch is checked before any applicant data is read for the model and again before saving.
 * automatic = cron/apply/after resume read: only applicants who applied after activation.
 * manual = a staff member pressed "Check": allowed for older applicants while the store is ON.
 * Never changes the stage, texts or emails anyone.
 */
export async function checkApplicantFit(
  sb: SupabaseClient<any>,
  applicationId: string,
  opts: { mode: FitMode; force?: boolean; loadScreening?: (orgId: string) => Promise<AiScreening>; model?: ModelCall },
): Promise<FitOutcome> {
  const loadScreening = opts.loadScreening ?? defaultLoadScreening;
  const { data: meta } = await sb.from("applications").select("id, org_id, job_id, dealership_id, created_at").eq("id", applicationId).maybeSingle();
  if (!meta) return { outcome: "failed", message: "Applicant not found." };
  const screening = await loadScreening(meta.org_id);
  const since = screeningSince(screening, meta.dealership_id);
  if (!since) return { outcome: "off", message: SCREENING_OFF_MESSAGE };
  if (opts.mode === "automatic" && !automaticScreeningAllowed(screening, meta.dealership_id, meta.created_at)) {
    return { outcome: "off", message: "Applied before AI screening was turned on; use Check to screen them." };
  }

  const { data: job } = await sb.from("jobs").select("questions, requirements").eq("org_id", meta.org_id).eq("id", meta.job_id).maybeSingle();
  if (!job) return { outcome: "failed", message: "Job not found." };
  const requirements = parseRequirements(job.requirements);
  if (!requirements.some((r) => levelOf(r) === "required")) return { outcome: "no_required", message: "This posting has no required criteria, so there's nothing to score." };

  const { data: app } = await sb.from("applications").select("answers, profile, resume_path, ai_fit").eq("id", applicationId).maybeSingle();
  if (!app) return { outcome: "failed", message: "Applicant not found." };
  const resume = savedResume(app.profile);
  const basis = fitBasis({ requirements }, resume?.read_at);
  if (!opts.force && !fitIsStale(savedFit(app.ai_fit), basis)) return { outcome: "current" };

  const { answersForAi, parseQuestions } = await import("@/lib/questions");
  const answers = (app.answers ?? {}) as Record<string, string>;
  const answered = parseQuestions(job.questions).filter((q) => {
    const answer = answers[q.id];
    if (typeof answer !== "string" || !answer.trim()) return false;
    switch (q.kind) {
      case "yes_no": return answer === "yes" || answer === "no";
      case "number": return Number.isFinite(Number(answer)) && /^-?\d+(?:\.\d+)?$/.test(answer);
      case "choice": return q.options?.includes(answer) === true;
      case "text": return false;
    }
  });
  const answerLines = answered.length ? answersForAi(answered, answers).split("\n").filter(Boolean) : [];
  const evidence = buildFitEvidence({ resume: resume as never, answerLines });
  const prompt = fitUserPrompt({ requirements, evidence });

  let out;
  try {
    out = fitOutputSchema.parse(await (opts.model ?? defaultModel)(FIT_SYSTEM_PROMPT, prompt));
  } catch (e) {
    const { friendlyAiError } = await import("@/lib/assistant.server");
    return { outcome: "failed", message: friendlyAiError(e) };
  }

  // Switched OFF (or OFF then ON again) while the model was working: discard the result.
  const after = screeningSince(await loadScreening(meta.org_id), meta.dealership_id);
  if (after !== since) return { outcome: "off", message: SCREENING_OFF_MESSAGE };

  const fit = toSavedFit(out, requirements, evidence, { basis, storeId: meta.dealership_id, hadResume: !!app.resume_path });
  const { error } = await sb.from("applications").update({ ai_fit: fit as any })
    .eq("org_id", meta.org_id).eq("id", applicationId).eq("dealership_id", meta.dealership_id);
  if (error) return { outcome: "failed", message: "Couldn't save the screening result." };
  return { outcome: "checked" };
}

/**
 * Scheduled catch-up for ON stores only, and only applicants who applied after activation
 * (the backlog is never screened silently). Waits until a resume is read (or 15 minutes without one).
 */
export async function checkPendingFits(sb: SupabaseClient<any>, limit = 3, deps: { loadScreening?: (orgId: string) => Promise<AiScreening>; model?: ModelCall } = {}): Promise<{ fitsChecked: number }> {
  const loadScreening = deps.loadScreening ?? defaultLoadScreening;
  const since = new Date(Date.now() - 60 * 24 * 3600e3).toISOString();
  const { data: rows } = await sb.from("applications")
    .select("id, org_id, dealership_id, created_at, resume_path, profile, ai_fit, jobs!inner(requirements, status)")
    .in("status", FIT_STAGES as unknown as string[]).is("archived_at", null).gte("created_at", since)
    .order("created_at", { ascending: false }).limit(400);
  let fitsChecked = 0, tried = 0;
  const settings = new Map<string, AiScreening>();
  for (const r of rows ?? []) {
    if (fitsChecked >= limit) break;
    if (!settings.has(r.org_id)) settings.set(r.org_id, await loadScreening(r.org_id));
    if (!automaticScreeningAllowed(settings.get(r.org_id)!, r.dealership_id, r.created_at)) continue;
    const job = r.jobs as unknown as { requirements: unknown; status: string };
    if (job.status !== "open") continue;
    const requirements = parseRequirements(job.requirements);
    if (!requirements.some((x) => levelOf(x) === "required")) continue;
    const resume = savedResume(r.profile);
    if (r.resume_path && !resume && +new Date(r.created_at) > Date.now() - 3 * 24 * 3600e3) continue; // resume not read yet
    if (!r.resume_path && +new Date(r.created_at) > Date.now() - 15 * 60e3) continue;
    if (!fitIsStale(savedFit(r.ai_fit), fitBasis({ requirements }, resume?.read_at))) continue;
    if (++tried > limit + 2) break;
    const out = await checkApplicantFit(sb, r.id, { mode: "automatic", loadScreening, ...(deps.model ? { model: deps.model } : {}) })
      .catch(() => ({ outcome: "failed" as const, message: "" }));
    if (out.outcome === "checked") fitsChecked++;
    else if (out.outcome === "failed" && /credits|busy|blocked|not configured/i.test(out.message ?? "")) break;
  }
  return { fitsChecked };
}
