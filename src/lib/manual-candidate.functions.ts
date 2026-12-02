import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { resumeStoragePath } from "@/lib/manual-candidate";

/** Mint an upload only for the user's RLS-visible applicant in the supplied group. */
export const prepareManualResumeUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string; applicationId: string; fileName: string }) => z.object({
    orgId: z.string().uuid(), applicationId: z.string().uuid(), fileName: z.string().min(1).max(200),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const path = resumeStoragePath(data.orgId, data.applicationId, data.fileName);
    if (!path) throw new Error("Resume must be a PDF, Word file or photo (JPG, PNG, HEIC).");
    const { data: app, error } = await context.supabase.from("applications").select("id")
      .eq("org_id", data.orgId).eq("id", data.applicationId).single();
    if (error || !app) throw new Error("Applicant not found.");
    const { data: signed, error: uploadError } = await context.supabase.storage.from("resumes").createSignedUploadUrl(path);
    if (uploadError || !signed) throw new Error(uploadError?.message ?? "Couldn't prepare the resume upload.");
    return { path, token: signed.token };
  });

/** After the file is linked, read it if needed and check this applicant's own job. No messaging path. */
export const processManualCandidateResume = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string; applicationId: string }) => z.object({ orgId: z.string().uuid(), applicationId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: app, error } = await context.supabase.from("applications").select("id, resume_path")
      .eq("org_id", data.orgId).eq("id", data.applicationId).single();
    if (error || !app?.resume_path) throw new Error("Resume not found.");
    const { readApplicantResume } = await import("@/lib/resume-read.server");
    const read = await readApplicantResume(context.supabase, app.id);
    const { checkApplicantFit } = await import("@/lib/ai-fit.server");
    const fit = await checkApplicantFit(context.supabase, app.id, { mode: "automatic", force: true });
    return { read, fit };
  });