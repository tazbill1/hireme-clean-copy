import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { ResumeRead } from "@/lib/resume-profile";

// ---------- Resume parsing ----------
// Staff "Add candidate": reads a dropped resume to fill the form. Rules live in resume-profile.ts.
export type ParsedResume = ResumeRead;

export const parseResume = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: { file: string; mime: string; jobs: { id: string; label: string }[] }) => {
    if (!i.file || i.file.length > 14_000_000) throw new Error("File is empty or larger than 10 MB.");
    return i;
  })
  .handler(async ({ data }) => {
    const { readResumeFile } = await import("@/lib/resume-read.server");
    const mime = data.mime;
    const kind = mime === "application/pdf" ? "pdf" : mime.startsWith("image/") ? "image"
      : mime.includes("wordprocessingml") ? "docx" : null;
    if (!kind) throw new Error("Please drop a PDF, Word (.docx) or image file.");
    return await readResumeFile(data.file, kind, mime, data.jobs.slice(0, 200));
  });

/** "Read resume" on an applicant: the signed-in user's own access decides whether it works. */
export const readApplicantResumeNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { readApplicantResume } = await import("@/lib/resume-read.server");
    const out = await readApplicantResume(context.supabase as any, data.applicationId, { force: true, markMissingFile: true });
    if (out.outcome === "failed") throw new Error(out.message ?? "Couldn't read the resume.");
    if (out.outcome === "read") {
      const { checkApplicantFit } = await import("@/lib/ai-fit.server");
      await checkApplicantFit(context.supabase as any, data.applicationId, { mode: "automatic" }).catch(() => null);
    }
    return out;
  });

/** "Check fit" on an applicant: compares them with their job's must-haves, as the signed-in user. */
export const checkApplicantFitNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { checkApplicantFit } = await import("@/lib/ai-fit.server");
    const out = await checkApplicantFit(context.supabase as any, data.applicationId, { mode: "manual", force: true });
    if (out.outcome === "failed" || out.outcome === "off" || out.outcome === "no_required") throw new Error(out.message ?? "Couldn't check the fit.");
    return out;
  });

// ---------- Two-way SMS assistant ----------
// The logic lives in assistant.server.ts so practice chat in the app and real texts
// from phones share one code path (keywords, AI reply, updates, outbox).
export const assistantMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: { applicationId: string; party: "candidate" | "manager"; body: string; tz: string }) => {
    if (!i.body?.trim() || i.body.length > 1600) throw new Error("Message is empty or too long.");
    if (i.party !== "candidate" && i.party !== "manager") throw new Error("Bad party.");
    return i;
  })
  .handler(async ({ data, context }) => {
    const { runAssistant } = await import("@/lib/assistant.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return runAssistant(context.supabase, supabaseAdmin, {
      applicationId: data.applicationId,
      party: data.party,
      body: data.body,
      actorId: context.userId,
      source: "practice",
    });
  });
