import type { SupabaseClient } from "@supabase/supabase-js";
import {
  imageMediaType, markResumeUnreadable, mergeResumeIntoProfile, RESUME_SYSTEM_PROMPT, resumeKind,
  resumeReadSchema, resumeUserPrompt, savedResume, markResumeReadFailure, shouldReadResumeAutomatically, type ResumeRead,
} from "@/lib/resume-profile";

const MAX_RESUME_BYTES = 10_500_000;

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The stored resume as something to hand the AI: a file/image part, or its text for Word. */
export async function resumeForAi(sb: SupabaseClient<any>, path: string | null): Promise<{ part: any | null; note: string }> {
  if (!path) return { part: null, note: "No resume on file." };
  const kind = resumeKind(path);
  if (!kind) return { part: null, note: "Their resume couldn't be read." };
  const { data: blob } = await sb.storage.from("resumes").download(path);
  if (!blob || blob.size > MAX_RESUME_BYTES) return { part: null, note: "Their resume couldn't be read." };
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const heic = imageMediaType(path) === "image/heic";
  const b64 = toBase64(heic ? await (await import("@/lib/heic.server")).heicToJpeg(bytes) : bytes);
  if (kind === "pdf") return { part: { type: "file", data: b64, mediaType: "application/pdf", filename: "resume.pdf" }, note: "Their resume is attached." };
  if (kind === "image") return { part: { type: "image", image: b64, mediaType: heic ? "image/jpeg" : imageMediaType(path) }, note: "A photo of their resume is attached." };
  const { docxText } = await import("@/lib/docx-text");
  const text = await docxText(b64).catch(() => "");
  return { part: null, note: text ? `Resume:\n${text.slice(0, 20000)}` : "Their resume couldn't be read." };
}

/** Asks the AI to read one resume, given as base64. Throws a friendly message on failure. */
export async function readResumeFile(b64: string, kind: "pdf" | "docx" | "image", mediaType: string, jobs: { id: string; label: string }[] = []): Promise<ResumeRead> {
  if (kind === "image" && (mediaType === "image/heic" || mediaType === "image/heif")) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const { heicToJpeg } = await import("@/lib/heic.server");
    b64 = toBase64(await heicToJpeg(bytes));
    mediaType = "image/jpeg";
  }
  const ask = resumeUserPrompt(jobs);
  let content: any[];
  if (kind === "pdf") content = [{ type: "text", text: ask }, { type: "file", data: b64, mediaType: "application/pdf", filename: "resume.pdf" }];
  else if (kind === "image") content = [{ type: "text", text: ask }, { type: "image", image: b64, mediaType }];
  else {
    const { docxText } = await import("@/lib/docx-text");
    const text = await docxText(b64).catch(() => "");
    if (!text) throw new Error("We couldn't read any text in that Word file.");
    content = [{ type: "text", text: `${ask}\n\nResume text:\n${text.slice(0, 40000)}` }];
  }
  const { streamText, Output } = await import("ai");
  const { lovableProvider, LOVABLE_MODEL, LOVABLE_OPTS, friendlyAiError } = await import("@/lib/assistant.server");
  try {
    const p = await lovableProvider();
    const result = streamText({
      model: p.responses(LOVABLE_MODEL) as any,
      system: RESUME_SYSTEM_PROMPT,
      messages: [{ role: "user", content }],
      output: Output.object({ schema: resumeReadSchema }),
      providerOptions: LOVABLE_OPTS,
    });
    return resumeReadSchema.parse(await result.output);
  } catch (e) {
    throw new Error(friendlyAiError(e));
  }
}

export type ReadOutcome = "read" | "unreadable" | "no_resume" | "already_read" | "not_uploaded" | "failed";

/**
 * Reads an applicant's stored resume and saves it on their profile (profile.resume), filling
 * ai_summary only if it's empty. Works with the admin client (apply, cron) or a signed-in user's
 * client (RLS decides reach). Never texts or emails anyone, and never changes the stage.
 */
export async function readApplicantResume(
  sb: SupabaseClient<any>,
  applicationId: string,
  opts: { force?: boolean; markMissingFile?: boolean } = {},
): Promise<{ outcome: ReadOutcome; message?: string }> {
  const { data: app } = await sb.from("applications").select("id, org_id, resume_path, profile").eq("id", applicationId).maybeSingle();
  if (!app) return { outcome: "failed", message: "Applicant not found." };
  if (!app.resume_path) return { outcome: "no_resume" };
  if (!opts.force && !shouldReadResumeAutomatically(app.profile)) return { outcome: "already_read" };

  const save = async (profile: Record<string, unknown>, summary?: string) => {
    // Re-read the profile right before saving so a text reply that landed meanwhile isn't lost.
    const { data: fresh } = await sb.from("applications").select("profile, ai_summary").eq("org_id", app.org_id).eq("id", applicationId).maybeSingle();
    const base: Record<string, unknown> = { ...((fresh?.profile as Record<string, unknown>) ?? {}), resume: profile["resume"] };
    for (const k of ["years_experience", "certifications", "current_title", "past_employers", "skills", "city"]) {
      const cur = base[k];
      if ((cur === undefined || cur === null || cur === "" || (Array.isArray(cur) && !cur.length)) && profile[k] !== undefined) base[k] = profile[k];
    }
    const patch: Record<string, unknown> = { profile: base };
    if (summary && !fresh?.ai_summary) patch["ai_summary"] = summary;
    const { error } = await sb.from("applications").update(patch).eq("org_id", app.org_id).eq("id", applicationId).select("id").single();
    if (error) throw new Error("Couldn't save what the resume says.");
  };

  const fail = async (message: string, outcome: ReadOutcome = "failed") => {
    const { data: fresh } = await sb.from("applications").select("profile").eq("org_id", app.org_id).eq("id", applicationId).maybeSingle();
    if (savedResume(fresh?.profile)?.status !== "read") await save(markResumeReadFailure(fresh?.profile ?? app.profile, message, !opts.force));
    return { outcome, message };
  };

  const kind = resumeKind(app.resume_path);
  if (!kind) {
    await save(markResumeUnreadable(app.profile, "Old Word (.doc) files can't be read. Ask for a PDF or .docx."));
    return { outcome: "unreadable", message: "Old Word (.doc) files can't be read." };
  }
  const { data: blob } = await sb.storage.from("resumes").download(app.resume_path);
  if (!blob) {
    return await fail(opts.markMissingFile ? "The resume file never finished uploading." : "The resume file isn't there.", "not_uploaded");
  }
  if (blob.size > MAX_RESUME_BYTES) {
    await save(markResumeUnreadable(app.profile, "The file is too large to read."));
    return { outcome: "unreadable", message: "The file is too large to read." };
  }
  let parsed: ResumeRead;
  try {
    const b64 = toBase64(new Uint8Array(await blob.arrayBuffer()));
    parsed = await readResumeFile(b64, kind, imageMediaType(app.resume_path));
  } catch (e) {
    const message = e instanceof Error ? e.message : "The AI couldn't read the resume.";
    return await fail(message);
  }
  await save(mergeResumeIntoProfile(app.profile, parsed), parsed.summary.trim() || undefined);
  return { outcome: "read" };
}

/**
 * Catch-up for the scheduled job: resumes from the last 3 days that haven't been read yet
 * (for example when the applicant closed the page right after applying). A few per run.
 */
export async function readPendingResumes(sb: SupabaseClient<any>, limit = 3): Promise<{ resumesRead: number; resumesSkipped: number }> {
  const since = new Date(Date.now() - 3 * 24 * 3600e3).toISOString();
  const settled = Date.now() - 10 * 60e3;
  const { data: rows } = await sb.from("applications").select("id, created_at, profile")
    .not("resume_path", "is", null).gte("created_at", since).is("archived_at", null)
    .or("profile->resume.is.null,profile->resume->>status.eq.failed")
    .or("profile->resume->>automatic_failures.is.null,profile->resume->>automatic_failures.lt.3")
    .order("created_at", { ascending: true }).limit(limit * 3);
  let resumesRead = 0, resumesSkipped = 0, tried = 0;
  for (const r of rows ?? []) {
    if (tried >= limit) break;
    if (!shouldReadResumeAutomatically(r.profile)) continue;
    // Give a just-submitted upload a few minutes to finish before calling it missing.
    if (+new Date(r.created_at) > Date.now() - 2 * 60e3) continue;
    tried++;
    try {
      const out = await readApplicantResume(sb, r.id, { markMissingFile: +new Date(r.created_at) < settled });
      if (out.outcome === "read") resumesRead++; else resumesSkipped++;
      if (out.outcome === "failed" && /credits|busy|blocked|not configured/i.test(out.message ?? "")) break;
    } catch { resumesSkipped++; }
  }
  return { resumesRead, resumesSkipped };
}
