import { z } from "zod";

/**
 * What the AI pulls out of a resume, how it's saved on the applicant (profile.resume) and
 * the tags managers filter on. Pure, so the rules are unit tested.
 * The texting assistant rewrites ai_summary from the conversation, so the resume's own
 * summary lives in profile.resume and only fills ai_summary when that is still empty.
 */

export const RESUME_ROLES = [
  "Sales", "Service technician", "Service advisor", "Parts", "Finance (F&I)", "BDC / internet",
  "Office / accounting", "Detail / porter", "Body shop", "Management", "Other",
] as const;
export const SENIORITY = ["Entry level", "Experienced", "Senior", "Manager"] as const;
export const EDUCATION = ["None listed", "High school / GED", "Trade school / certificate", "Associate degree", "Bachelor's degree", "Graduate degree"] as const;

/** File types the reader handles. Old .doc files are stored but can't be read. */
// WebP stays readable for files already stored; new uploads still reject it.
export const READABLE_RESUME_EXTS = ["pdf", "docx", "png", "jpg", "jpeg", "heic", "webp"] as const;
export const RESUME_ACCEPT = ".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic";

export function resumeKind(path: string | null | undefined): "pdf" | "docx" | "image" | null {
  const ext = (path ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (["png", "jpg", "jpeg", "heic", "webp"].includes(ext)) return "image";
  return null;
}

export function imageMediaType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return `image/${ext === "jpg" ? "jpeg" : ext}`;
}

/** Shape the AI fills in. Contact fields are used only by staff "Add candidate" to fill the form. */
export const resumeReadSchema = z.object({
  full_name: z.string(),
  email: z.string(),
  phone: z.string(),
  city: z.string(),
  years_experience: z.number().nullable(),
  current_title: z.string(),
  role: z.enum(RESUME_ROLES),
  seniority: z.enum(SENIORITY),
  education: z.enum(EDUCATION),
  certifications: z.array(z.string()),
  past_employers: z.array(z.string()),
  skills: z.array(z.string()),
  language: z.string(),
  summary: z.string(),
  suggested_job_id: z.string().nullable(),
});
export type ResumeRead = z.infer<typeof resumeReadSchema>;

export const RESUME_SYSTEM_PROMPT = [
  "You read resumes for car dealership hiring teams. Be accurate and never invent details; use \"\" or [] when something isn't there.",
  "Resumes may be in any language or a photo of a paper resume. Always answer in English, translating as needed, and set language to the resume's language in English (for example \"Spanish\").",
  "role: the dealership role the person fits best, from their experience. seniority: Entry level (under 2 years or no related work), Experienced (2 to 6 years), Senior (7+ years), Manager (has led a team or department).",
  "education: the highest level listed; None listed if there is none.",
  "skills: up to 10 short job skills (for example \"Diagnostics\", \"CDK\", \"Customer service\"). certifications: licenses and certifications exactly as named (for example \"ASE Master\", \"Forklift\").",
  "summary: 2 to 3 plain sentences a busy manager can skim: current or last role, years of experience, standout strengths.",
  "Never mention or guess age, race, gender, religion, national origin, disability, marital or family status, or other protected traits, and don't use photos of the person.",
  "If a resume shows a Social Security number (SSN), ignore it: never extract, store or repeat it.",
  "Never reject anyone, change a stage or send a text or email.",
].join(" ");

export function resumeUserPrompt(jobs: { id: string; label: string }[] = []): string {
  return jobs.length
    ? `Read this applicant's resume. Pick the best matching job id from this list, or null:\n${jobs.map((j) => `${j.id}: ${j.label}`).join("\n")}`
    : "Read this applicant's resume. Set suggested_job_id to null.";
}

export type SavedResume = {
  status: "read" | "unreadable" | "failed";
  automatic_failures?: number;
  read_at: string;
  reason?: string;
  summary?: string;
  current_title?: string;
  role?: string;
  seniority?: string;
  education?: string;
  years_experience?: number | null;
  skills?: string[];
  certifications?: string[];
  past_employers?: string[];
  language?: string;
};

const clean = (list: unknown, max: number) => [...new Set((Array.isArray(list) ? list : [])
  .map((s) => String(s ?? "").replace(/\s+/g, " ").trim()).filter((s) => s && s.length <= 60))].slice(0, max);

/** Applicant profile with the resume saved under profile.resume. Fills the top-level facts only
 * when they're still empty, so details the applicant gave by text always win. */
export function mergeResumeIntoProfile(profile: unknown, r: ResumeRead, now = new Date()): Record<string, unknown> {
  const p: Record<string, unknown> = { ...((profile && typeof profile === "object" && !Array.isArray(profile)) ? profile as Record<string, unknown> : {}) };
  const saved: SavedResume = {
    status: "read",
    read_at: now.toISOString(),
    summary: r.summary.trim().slice(0, 600),
    current_title: r.current_title.trim().slice(0, 80),
    role: r.role,
    seniority: r.seniority,
    education: r.education,
    years_experience: r.years_experience != null && Number.isFinite(r.years_experience) ? Math.max(0, Math.min(60, Math.round(r.years_experience))) : null,
    skills: clean(r.skills, 10),
    certifications: clean(r.certifications, 10),
    past_employers: clean(r.past_employers, 6),
    language: r.language.trim().slice(0, 30),
  };
  p["resume"] = saved;
  const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
  if (empty(p["years_experience"]) && saved.years_experience != null) p["years_experience"] = saved.years_experience;
  if (empty(p["certifications"]) && saved.certifications?.length) p["certifications"] = saved.certifications;
  if (empty(p["current_title"]) && saved.current_title) p["current_title"] = saved.current_title;
  if (empty(p["past_employers"]) && saved.past_employers?.length) p["past_employers"] = saved.past_employers;
  if (empty(p["skills"]) && saved.skills?.length) p["skills"] = saved.skills;
  if (empty(p["city"]) && r.city.trim()) p["city"] = r.city.trim().slice(0, 60);
  return p;
}

export function markResumeUnreadable(profile: unknown, reason: string, now = new Date()): Record<string, unknown> {
  const p: Record<string, unknown> = { ...((profile && typeof profile === "object" && !Array.isArray(profile)) ? profile as Record<string, unknown> : {}) };
  p["resume"] = { status: "unreadable", read_at: now.toISOString(), reason } satisfies SavedResume;
  return p;
}

export function savedResume(profile: unknown): SavedResume | null {
  const r = (profile as Record<string, unknown> | null)?.["resume"];
  return r && typeof r === "object" && !Array.isArray(r) && ["read", "unreadable", "failed"].includes((r as SavedResume).status) ? r as SavedResume : null;
}

export const MAX_AUTOMATIC_RESUME_FAILURES = 3;

export function shouldReadResumeAutomatically(profile: unknown): boolean {
  const r = savedResume(profile);
  return !r || (r.status === "failed" && (r.automatic_failures ?? 0) < MAX_AUTOMATIC_RESUME_FAILURES);
}

export function markResumeReadFailure(profile: unknown, reason: string, automatic: boolean, now = new Date()): Record<string, unknown> {
  const p: Record<string, unknown> = { ...((profile && typeof profile === "object" && !Array.isArray(profile)) ? profile as Record<string, unknown> : {}) };
  const prior = savedResume(profile);
  if (prior?.status === "read") return p;
  const count = Math.min(MAX_AUTOMATIC_RESUME_FAILURES, (prior?.automatic_failures ?? 0) + (automatic ? 1 : 0));
  p["resume"] = { status: "failed", read_at: now.toISOString(), reason, automatic_failures: count } satisfies SavedResume;
  return p;
}

// ---------- Tags and filters ----------

export type ResumeTags = { role: string | null; seniority: string | null; education: string | null; skills: string[] };

/** Tags for one applicant: role, seniority and education from the resume; skills include certifications
 * from the resume and anything the applicant told the assistant by text. */
export function resumeTags(profile: unknown): ResumeTags {
  const r = savedResume(profile);
  const p = (profile ?? {}) as Record<string, unknown>;
  const read = r?.status === "read" ? r : null;
  const skills = clean([...(read?.certifications ?? []), ...(read?.skills ?? []), ...(Array.isArray(p["certifications"]) ? p["certifications"] : [])], 40);
  const seen = new Set<string>();
  return {
    role: read?.role ?? null,
    seniority: read?.seniority ?? null,
    education: read?.education ?? null,
    skills: skills.filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }),
  };
}

export type TagFilter = { role?: string; seniority?: string; education?: string; skill?: string };

export function tagFilterActive(f: TagFilter): boolean {
  return !!(f.role || f.seniority || f.education || f.skill);
}

/** Education counts as met when the applicant has that level or higher. */
export function matchesTags(profile: unknown, f: TagFilter): boolean {
  if (!tagFilterActive(f)) return true;
  const t = resumeTags(profile);
  if (f.role && t.role !== f.role) return false;
  if (f.seniority && t.seniority !== f.seniority) return false;
  if (f.education) {
    const want = (EDUCATION as readonly string[]).indexOf(f.education);
    const have = t.education ? (EDUCATION as readonly string[]).indexOf(t.education) : -1;
    if (want > 0 && have < want) return false;
  }
  if (f.skill) {
    const k = f.skill.toLowerCase();
    if (!t.skills.some((s) => s.toLowerCase() === k)) return false;
  }
  return true;
}

/** The skills and certifications to offer in the filter: the most common first (ties A to Z). */
export function skillOptions(profiles: unknown[], max = 40): string[] {
  const counts = new Map<string, { label: string; n: number }>();
  for (const p of profiles) for (const s of resumeTags(p).skills) {
    const k = s.toLowerCase();
    const c = counts.get(k);
    if (c) c.n++; else counts.set(k, { label: s, n: 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).slice(0, max).map((c) => c.label);
}
