import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { resumeExtension, resumeStoragePath } from "@/lib/manual-candidate";

const resumeFileNameSchema = z.string().max(200).refine((name) => resumeExtension(name) !== null, "Resume must be a PDF, Word file or photo (JPG, PNG, HEIC).").optional();

function publicClient() {
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  return createClient<Database>(process.env["SUPABASE_URL"]!, key, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

export const getCareers = createServerFn({ method: "GET" })
  .inputValidator((d: { slug: string; scan?: string }) => z.object({ slug: z.string().min(1).max(60), scan: z.string().max(16).optional() }).parse(d))
  .handler(async ({ data }) => {
    const sb = publicClient();
    const { data: org } = await sb.from("organizations").select("id, name, slug").eq("slug", data.slug).maybeSingle();
    if (!org) return null;
    const { supabaseAdmin: adm } = await import("@/integrations/supabase/client.server");
    // Public store columns only; anonymous RLS on dealerships is intentionally closed.
    const [{ data: stores }, { data: jobs }] = await Promise.all([
      adm.from("dealerships").select("id, name, brand, city, state").eq("org_id", org.id).order("name"),
      sb.from("jobs").select("id, title, department, employment_type, pay_min, pay_max, pay_period, dealership_id, created_at")
        .eq("org_id", org.id).eq("status", "open").order("created_at", { ascending: false }),
    ]);
    const { parsePublicEventCoverage } = await import("@/lib/event-coverage");
    const coverage = data.scan ? parsePublicEventCoverage((await sb.rpc("resolve_event_coverage", { _code: data.scan })).data) : null;
    const scoped = coverage && coverage.orgSlug === org.slug && coverage.mode !== "legacy" ? coverage : null;
    return { org, stores: scoped ? scoped.stores : coverage?.orgSlug === org.slug ? coverage.stores : stores ?? [], jobs: (jobs ?? []).filter((j) => !scoped || scoped.storeIds.includes(j.dealership_id)) };
  });

export const getPublicJob = createServerFn({ method: "GET" })
  .inputValidator((d: { jobId: string }) => z.object({ jobId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const sb = publicClient();
    // Only public columns: hiring-manager phones and question rules stay private.
    const { data: job } = await sb
      .from("jobs")
      .select("id, org_id, dealership_id, title, department, description, division, employment_type, pay_min, pay_max, pay_period, status, created_at")
      .eq("id", data.jobId).eq("status", "open").maybeSingle();
    if (!job) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { parseQuestions, toPublic } = await import("@/lib/questions");
    const { data: q } = await supabaseAdmin.from("jobs").select("questions").eq("id", job.id).maybeSingle();
    const questions = toPublic(parseQuestions(q?.questions));
    const [{ data: store }, { data: org }] = await Promise.all([
      supabaseAdmin.from("dealerships").select("id, name, brand, city, state, address, assistant_name").eq("id", job.dealership_id).maybeSingle(),
      sb.from("organizations").select("id, name, slug").eq("id", job.org_id).maybeSingle(),
    ]);
    return { job, store, org, questions };
  });

const applySchema = z.object({
  jobId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  linkedinUrl: z.string().trim().max(300).optional().or(z.literal("")),
  source: z.string().trim().max(40).optional(),
  sourceDetail: z.string().trim().max(120).optional(),
  scan: z.string().trim().max(16).optional(),
  resumeFileName: resumeFileNameSchema,
  smsConsent: z.boolean().optional(),
  answers: z.record(z.string().max(40), z.union([z.string().max(500), z.number(), z.boolean()])).optional(),
  ref: z.string().trim().max(20).optional(),
  refVia: z.enum(["link", "qr"]).optional(),
  referredBy: z.string().trim().max(120).optional(),
});

/** Public referral lookup: name only, active referrers in this group. */
export const getReferrer = createServerFn({ method: "GET" })
  .inputValidator((d: { orgId: string; code: string }) => z.object({ orgId: z.string().uuid(), code: z.string().max(20) }).parse(d))
  .handler(async ({ data }) => {
    const { cleanCode } = await import("@/lib/referrals");
    const code = cleanCode(data.code);
    if (!code) return null;
    const { data: rows } = await publicClient().rpc("referrer_by_code", { _org: data.orgId, _code: code });
    const r = rows?.[0];
    return r ? { name: r.employee_name } : null;
  });

export const submitApplication = createServerFn({ method: "POST" })
  .inputValidator((d: z.input<typeof applySchema>) => applySchema.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: job } = await supabaseAdmin.from("jobs").select("id, org_id, dealership_id, status, questions").eq("id", data.jobId).maybeSingle();
    if (!job || job.status !== "open") throw new Error("This job is no longer accepting applications.");
    // Screening questions: check the answers, and flag (never reject) unmet requirements.
    const { cleanAnswers, parseQuestions, unmet } = await import("@/lib/questions");
    const questions = parseQuestions(job.questions);
    const answers = cleanAnswers(questions, data.answers);
    const knockoutFailed = unmet(questions, answers).length > 0;
    const email = data.email.toLowerCase();
    const phone = data.phone || null;
    // Find an existing candidate in this group by email, then by phone, or create one.
    // Separate .eq() lookups keep user input out of a hand-built filter string.
    let candidateId: string | null = null;
    const byEmail = await supabaseAdmin.from("candidates").select("id, sms_opt_in")
      .eq("org_id", job.org_id).eq("email", email).limit(1);
    let existing = byEmail.data?.[0];
    if (!existing && phone) {
      const byPhone = await supabaseAdmin.from("candidates").select("id, sms_opt_in")
        .eq("org_id", job.org_id).eq("phone", phone).limit(1);
      existing = byPhone.data?.[0];
    }
    if (existing) {
      candidateId = existing.id;
    } else {
      const { data: created, error: candidateError } = await supabaseAdmin.from("candidates").insert({
        org_id: job.org_id, full_name: data.fullName, email, phone,
        sms_opt_in: !!data.smsConsent,
        sms_opt_in_at: data.smsConsent ? new Date().toISOString() : null,
        consent_source: data.smsConsent ? "apply_form" : null,
      }).select("id").single();
      if (candidateError || !created) throw new Error("We couldn't save your application. Please try again.");
      candidateId = created.id;
    }
    const { recordSmsConsent } = await import("@/lib/sms-consent.server");
    await recordSmsConsent(supabaseAdmin, job.org_id, candidateId, data.smsConsent, data.phone, "apply_form");
    const { normalizeLinkedInUrl } = await import("@/lib/linkedin");
    const linkedinUrl = normalizeLinkedInUrl(data.linkedinUrl);
    if (data.linkedinUrl?.trim() && !linkedinUrl) throw new Error("Please paste your LinkedIn profile link (linkedin.com/in/…)");
    // Employee referral: a valid ?ref= code wins; otherwise keep what the candidate typed.
    let referrerId: string | null = null;
    let referralSource: string | null = null;
    let referredByText: string | null = null;
    {
      const { cleanCode, matchTypedReferrer } = await import("@/lib/referrals");
      const code = cleanCode(data.ref);
      if (code) {
        const { data: r } = await supabaseAdmin.from("referrers").select("id")
          .eq("org_id", job.org_id).eq("referral_code", code).eq("active", true).maybeSingle();
        if (r) { referrerId = r.id; referralSource = data.refVia ?? "link"; }
      }
      if (!referrerId && data.referredBy?.trim()) {
        referredByText = data.referredBy.trim();
        referralSource = "typed";
        const { data: refs } = await supabaseAdmin.from("referrers")
          .select("id, employee_name, store_id, active, referral_code").eq("org_id", job.org_id).eq("active", true);
        referrerId = matchTypedReferrer(referredByText, refs ?? [])?.id ?? null;
      }
    }
    // Event / store QR scan: an active event in this group tags the applicant (the database sets source + detail).
    let recruitingEventId: string | null = null;
    let scanSource: string | null = null;
    {
      const { cleanScanCode } = await import("@/lib/scan");
      const code = cleanScanCode(data.scan);
      if (code) {
        const { data: ev } = await supabaseAdmin.from("recruiting_events").select("id, coverage_mode")
          .eq("org_id", job.org_id).eq("code", code).eq("is_active", true).maybeSingle();
        if (ev) {
          const { parsePublicEventCoverage } = await import("@/lib/event-coverage");
          const scope = parsePublicEventCoverage((await supabaseAdmin.rpc("resolve_event_coverage", { _code: code })).data);
          if (ev.coverage_mode === "legacy" || scope?.storeIds.includes(job.dealership_id)) recruitingEventId = ev.id;
        }
        else {
          const { data: st } = await supabaseAdmin.from("dealerships").select("id").eq("org_id", job.org_id).eq("qr_code", code).maybeSingle();
          if (st) scanSource = "store_qr";
        }
      }
    }
    const { data: app, error } = await supabaseAdmin.from("applications").insert({
      recruiting_event_id: recruitingEventId,
      referrer_id: referrerId, referral_source: referralSource, referred_by_text: referredByText,
      org_id: job.org_id, job_id: job.id, dealership_id: job.dealership_id,
      full_name: data.fullName, email, phone,
      linkedin_url: linkedinUrl,
      source: (scanSource ?? (data.source || "careers")).toLowerCase(),
      source_detail: scanSource ? null : data.sourceDetail || null, // source_channel is derived from source by a database trigger
      candidate_id: candidateId,
      profile: { sms_consent: data.smsConsent === true },
      answers,
      knockout_failed: knockoutFailed,
    }).select("id, status_token").single();
    if (error) throw new Error("We couldn't save your application. Please try again.");
    await supabaseAdmin.from("application_events").insert({
      org_id: job.org_id, application_id: app.id, kind: "applied", message: "Application received",
    });
    // AI-use notice shown above the submit button: keep the exact wording as evidence.
    {
      const { AI_NOTICE_TEXT, AI_NOTICE_VERSION } = await import("@/lib/ai-notice");
      await supabaseAdmin.from("applicant_consents").insert({
        org_id: job.org_id, store_id: job.dealership_id, applicant_id: app.id,
        consent_type: "ai_notice", granted: true, consent_text: AI_NOTICE_TEXT,
        consent_version: AI_NOTICE_VERSION, source: "careers_form",
      });
    }
    // Welcome text (respects consent, STOP and texting hours; never blocks applying).
    const { welcomeOnApply } = await import("@/lib/workflows/run.server");
    await welcomeOnApply(supabaseAdmin, app.id);
    // Recruiter screens first (Settings > Applicant routing): tell the recruiter. Never throws.
    const { alertRecruiterOnApply } = await import("@/lib/routing.server");
    await alertRecruiterOnApply(supabaseAdmin, app.id);
    const { emailApplicant } = await import("@/lib/email/applicant.server");
    await emailApplicant(supabaseAdmin, app.id, { kind: "confirmation" });
    let uploadUrl: string | null = null;
    let uploadToken: string | null = null;
    let resumePath: string | null = null;
    if (data.resumeFileName) {
      const ext = resumeExtension(data.resumeFileName);
      resumePath = `${job.org_id}/${app.id}/resume.${ext}`;
      const { data: signed } = await supabaseAdmin.storage.from("resumes").createSignedUploadUrl(resumePath);
      uploadUrl = signed?.signedUrl ?? null;
      uploadToken = signed?.token ?? null;
      await supabaseAdmin.from("applications").update({ resume_path: resumePath, resume_file_name: data.resumeFileName }).eq("org_id", job.org_id).eq("id", app.id);
    }
    return { token: app.status_token, resumePath, uploadToken };
  });

/** Issue or verify a resume upload for a recent application identified by its private token. */
export const applicationResumeUpload = createServerFn({ method: "POST" })
  .inputValidator((data: { token: string; fileName: string; uploaded: boolean }) => z.object({
    token: z.string().uuid(),
    fileName: resumeFileNameSchema.unwrap(),
    uploaded: z.boolean(),
  }).parse(data))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: app } = await supabaseAdmin.from("applications")
      .select("id, org_id, created_at, resume_path")
      .eq("status_token", data.token).maybeSingle();
    if (!app || Date.parse(app.created_at) < Date.now() - 3600e3) return { status: "failed" } as const;
    const path = resumeStoragePath(app.org_id, app.id, data.fileName);
    if (!path || (app.resume_path && app.resume_path !== path)) return { status: "failed" } as const;

    const bucket = supabaseAdmin.storage.from("resumes");
    const folder = `${app.org_id}/${app.id}`;
    const name = path.slice(folder.length + 1);
    const { data: files, error: listError } = await bucket.list(folder, { search: name });
    if (listError) return { status: "failed" } as const;
    if (files?.some((file) => file.name === name)) {
      if (app.resume_path === path) return { status: "saved" } as const;
      const { data: saved } = await supabaseAdmin.from("applications")
        .update({ resume_path: path, resume_file_name: data.fileName })
        .eq("org_id", app.org_id).eq("id", app.id).is("resume_path", null)
        .select("id").maybeSingle();
      return saved ? { status: "saved" } as const : { status: "failed" } as const;
    }
    if (data.uploaded) return { status: "failed" } as const;

    const { data: signed } = await bucket.createSignedUploadUrl(path, { upsert: false });
    return signed?.token
      ? { status: "ready", path, uploadToken: signed.token } as const
      : { status: "failed" } as const;
  });

/**
 * Called by the apply page right after the resume upload finishes: the AI reads the resume
 * into the applicant's profile. Only works once, within an hour of applying, for the applicant
 * holding the private status token. The scheduled job catches any the page didn't reach.
 */
export const readMyResume = createServerFn({ method: "POST" })
  .inputValidator((d: { token: string }) => z.object({ token: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: app } = await supabaseAdmin.from("applications").select("id, created_at, resume_path")
      .eq("status_token", data.token).maybeSingle();
    if (!app?.resume_path || +new Date(app.created_at) < Date.now() - 3600e3) return { ok: false };
    const { readApplicantResume } = await import("@/lib/resume-read.server");
    const out = await readApplicantResume(supabaseAdmin, app.id).catch(() => ({ outcome: "failed" as const }));
    if (out.outcome === "read") {
      // Then the fit check against the job's must-haves, so the ranking is ready for the manager.
      const { checkApplicantFit } = await import("@/lib/ai-fit.server");
      await checkApplicantFit(supabaseAdmin, app.id, { mode: "automatic" }).catch(() => null);
    }
    return { ok: out.outcome === "read" };
  });

export const getApplicationStatus = createServerFn({ method: "GET" })
  .inputValidator((d: { token: string }) => z.object({ token: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: app } = await supabaseAdmin.from("applications")
      .select("id, org_id, full_name, status, created_at, updated_at, job_id, dealership_id")
      .eq("status_token", data.token).maybeSingle();
    if (!app) return null;
    const { thankYouVideoUrl } = await import("@/lib/store-videos.server");
    const thankYouVideo = await thankYouVideoUrl(supabaseAdmin, app.org_id, app.dealership_id);
    const [{ data: job }, { data: store }, { data: events }] = await Promise.all([
      supabaseAdmin.from("jobs").select("title").eq("id", app.job_id).maybeSingle(),
      supabaseAdmin.from("dealerships").select("name, assistant_name").eq("id", app.dealership_id).maybeSingle(),
      supabaseAdmin.from("application_events").select("kind, message, created_at").eq("application_id", app.id).order("created_at"),
    ]);
    return {
      firstName: app.full_name.split(" ")[0],
      status: app.status,
      appliedAt: app.created_at,
      updatedAt: app.updated_at,
      jobTitle: job?.title ?? "",
      storeName: store?.name ?? "",
      assistantName: store?.assistant_name ?? "Penny",
      thankYouVideo,
      events: (events ?? []).map((e) => ({ kind: e.kind, message: e.message, at: e.created_at })),
    };
  });

const contactSchema = z.object({
  orgSlug: z.string().min(1).max(60),
  jobId: z.string().uuid().nullable(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(255),
  phone: z.string().trim().max(30).optional(),
  message: z.string().trim().min(1).max(2000),
  /** Hidden field real people leave empty. */
  website: z.string().max(0).optional(),
});

/**
 * Careers-site contact form. Each message lands in the pipeline as a new applicant
 * (stage New, source "Our website") with the message in their notes. With no job
 * picked, it goes on the group's newest open job, flagged "any role".
 */
export const submitContact = createServerFn({ method: "POST" })
  .inputValidator((d: z.input<typeof contactSchema>) => contactSchema.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: org } = await supabaseAdmin.from("organizations").select("id").eq("slug", data.orgSlug).maybeSingle();
    if (!org) throw new Error("This careers site isn't available.");
    let q = supabaseAdmin.from("jobs").select("id, dealership_id").eq("org_id", org.id).eq("status", "open");
    q = data.jobId ? q.eq("id", data.jobId) : q.order("created_at", { ascending: false });
    const { data: jobs } = await q.limit(1);
    const job = jobs?.[0];
    if (!job) throw new Error("There are no open jobs right now. Please check back soon.");
    const email = data.email.toLowerCase();
    const { data: cand } = await supabaseAdmin.from("candidates").select("id").eq("org_id", org.id).eq("email", email).limit(1);
    let candidateId = cand?.[0]?.id ?? null;
    if (!candidateId) {
      const { data: created } = await supabaseAdmin.from("candidates")
        .insert({ org_id: org.id, full_name: data.fullName, email, phone: data.phone || null }).select("id").single();
      candidateId = created?.id ?? null;
    }
    const note = `${data.jobId ? "" : "Interested in any open role. "}Message from the careers site:\n${data.message}`;
    const { data: app, error } = await supabaseAdmin.from("applications").insert({
      org_id: org.id, job_id: job.id, dealership_id: job.dealership_id, full_name: data.fullName, email,
      phone: data.phone || null, source: "own_site", candidate_id: candidateId, notes: note,
    }).select("id").single();
    if (error || !app) throw new Error("We couldn't send your message. Please try again.");
    await supabaseAdmin.from("application_events").insert({
      org_id: org.id, application_id: app.id, kind: "applied", message: "Contacted us through the careers site",
    });
    const { emailApplicant } = await import("@/lib/email/applicant.server");
    await emailApplicant(supabaseAdmin, app.id, { kind: "confirmation" });
    const { thankYouVideoUrl } = await import("@/lib/store-videos.server");
    return { ok: true, thankYouVideo: await thankYouVideoUrl(supabaseAdmin, org.id, job.dealership_id) };
  });

/** Looks up an event (/e/CODE) or store (/s/CODE) QR code. Returns only where to send the visitor. */
export const resolveScanCode = createServerFn({ method: "GET" })
  .inputValidator((d: { code: string; kind: "event" | "store" }) => z.object({ code: z.string().max(40), kind: z.enum(["event", "store"]) }).parse(d))
  .handler(async ({ data }) => {
    const { cleanScanCode } = await import("@/lib/scan");
    const { CAREERS_ORG_SLUG } = await import("@/lib/site");
    const code = cleanScanCode(data.code);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const slugOf = async (orgId: string) => (await supabaseAdmin.from("organizations").select("slug").eq("id", orgId).maybeSingle()).data?.slug ?? null;
    const openJob = async (jobId: string | null) => {
      if (!jobId) return null;
      const { data: j } = await supabaseAdmin.from("jobs").select("id").eq("id", jobId).eq("status", "open").maybeSingle();
      return j?.id ?? null;
    };
    if (code && data.kind === "event") {
      const { data: ev } = await supabaseAdmin.from("recruiting_events").select("org_id, store_id, job_id, is_active, coverage_mode").eq("code", code).maybeSingle();
      if (ev) {
        const orgSlug = await slugOf(ev.org_id);
        if (ev.is_active && orgSlug) return { active: true as const, code, scan: { kind: "event" as const, orgSlug, storeId: ev.coverage_mode === "legacy" ? ev.store_id : null, jobId: ev.coverage_mode === "legacy" ? await openJob(ev.job_id) : null } };
        return { active: false as const, orgSlug: orgSlug ?? CAREERS_ORG_SLUG };
      }
    }
    if (code && data.kind === "store") {
      const { data: st } = await supabaseAdmin.from("dealerships").select("id, org_id").eq("qr_code", code).maybeSingle();
      const orgSlug = st ? await slugOf(st.org_id) : null;
      if (st && orgSlug) return { active: true as const, code, scan: { kind: "store" as const, orgSlug, storeId: st.id, jobId: null } };
    }
    return { active: false as const, orgSlug: CAREERS_ORG_SLUG };
  });

/** Public event DTO: only public branding, covered store locations and advertised jobs. */
export const getEventLanding = createServerFn({ method: "GET" })
  .inputValidator((d: { code: string }) => z.object({ code: z.string().min(4).max(16) }).parse(d))
  .handler(async ({ data }) => {
    const { cleanScanCode } = await import("@/lib/scan");
    const code = cleanScanCode(data.code);
    if (!code) return null;
    const sb = publicClient();
    const { parsePublicEventCoverage } = await import("@/lib/event-coverage");
    const scope = parsePublicEventCoverage((await sb.rpc("resolve_event_coverage", { _code: code })).data);
    if (!scope) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: event } = await supabaseAdmin.from("recruiting_events")
      .select("id, org_id, name, event_date, location, code, general_application_enabled, job_id")
      .eq("code", code).eq("is_active", true).maybeSingle();
    if (!event) return null;
    const [{ data: org }, { data: jobs }] = await Promise.all([
      sb.from("organizations").select("name, slug").eq("id", event.org_id).maybeSingle(),
      sb.from("jobs").select("id, title, department, dealership_id").eq("org_id", event.org_id).eq("status", "open"),
    ]);
    if (!org) return null;
    return { event: { name: event.name, date: event.event_date, location: event.location, code, generalEnabled: event.general_application_enabled }, org, stores: scope.stores, jobs: (jobs ?? []).filter((j) => scope.storeIds.includes(j.dealership_id) && (!event.job_id || j.id === event.job_id)) };
  });

export const recordEventVisit = createServerFn({ method: "POST" })
  .inputValidator((d: { code: string; sessionId: string }) => z.object({ code: z.string().min(4).max(16), sessionId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { cleanScanCode } = await import("@/lib/scan");
    const code = cleanScanCode(data.code);
    if (!code) return { ok: false };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: event } = await supabaseAdmin.from("recruiting_events").select("id, org_id").eq("code", code).eq("is_active", true).maybeSingle();
    if (!event) return { ok: false };
    const { error } = await supabaseAdmin.from("recruiting_event_visits").upsert({ org_id: event.org_id, event_id: event.id, session_id: data.sessionId }, { onConflict: "event_id,session_id", ignoreDuplicates: true });
    return { ok: !error };
  });

const eventApplicationSchema = z.object({
  code: z.string().min(4).max(16), storeId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200),
  phone: z.string().trim().max(30), department: z.string().trim().min(1).max(100),
  linkedinUrl: z.string().trim().max(300), resumeFileName: resumeFileNameSchema,
  website: z.string().max(0), smsConsent: z.boolean().optional(),
});

/** General interest is a distinct closed job anchor, never a random advertised opening. Texts only with consent. */
export const submitEventApplication = createServerFn({ method: "POST" })
  .inputValidator((d: z.input<typeof eventApplicationSchema>) => eventApplicationSchema.parse(d))
  .handler(async ({ data }) => {
    const { cleanScanCode } = await import("@/lib/scan");
    const { normalizeLinkedInUrl } = await import("@/lib/linkedin");
    const code = cleanScanCode(data.code);
    const linkedin = normalizeLinkedInUrl(data.linkedinUrl);
    if (!code || (data.linkedinUrl && !linkedin)) throw new Error("Please check the event link and LinkedIn address.");
    const { parsePublicEventCoverage } = await import("@/lib/event-coverage");
    const { eventAcceptsStore } = await import("@/lib/event-results");
    const sb = publicClient();
    const scope = parsePublicEventCoverage((await sb.rpc("resolve_event_coverage", { _code: code })).data);
    if (!scope || !eventAcceptsStore(scope.storeIds, data.storeId)) throw new Error("Pick a store covered by this event.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: event } = await supabaseAdmin.from("recruiting_events").select("id, org_id, name").eq("code", code).eq("is_active", true).eq("general_application_enabled", true).maybeSingle();
    if (!event) throw new Error("This event is not accepting general applications.");
    const { data: jobId, error: jobError } = await supabaseAdmin.rpc("event_general_job", { _event: event.id, _store: data.storeId });
    if (jobError || !jobId) throw new Error("We couldn't start your application. Please try again.");
    const email = data.email.toLowerCase();
    const { data: candidate } = await supabaseAdmin.from("candidates").select("id").eq("org_id", event.org_id).eq("email", email).limit(1);
    let candidateId = candidate?.[0]?.id ?? null;
    if (!candidateId) {
      const { data: created, error } = await supabaseAdmin.from("candidates").insert({ org_id: event.org_id, full_name: data.fullName, email, phone: data.phone || null }).select("id").single();
      if (error) throw new Error("We couldn't save your application. Please try again.");
      candidateId = created.id;
    }
    const { recordSmsConsent } = await import("@/lib/sms-consent.server");
    await recordSmsConsent(supabaseAdmin, event.org_id, candidateId, data.smsConsent, data.phone, "event_form");
    const { data: app, error } = await supabaseAdmin.from("applications").insert({
      org_id: event.org_id, job_id: jobId, dealership_id: data.storeId, recruiting_event_id: event.id,
      full_name: data.fullName, email, phone: data.phone || null, candidate_id: candidateId,
      linkedin_url: linkedin, source: "recruiting_event", open_to_other_stores: true,
      notes: `General application · Interested in ${data.department}. Event: ${event.name}.`,
      profile: { general_application: true, department_interest: data.department, sms_consent: data.smsConsent === true },
    }).select("id, status_token").single();
    if (error || !app) throw new Error("We couldn't save your application. Please try again.");
    await supabaseAdmin.from("application_events").insert({ org_id: event.org_id, application_id: app.id, kind: "applied", message: `General application received at ${event.name}` });
    const { AI_NOTICE_TEXT, AI_NOTICE_VERSION } = await import("@/lib/ai-notice");
    await supabaseAdmin.from("applicant_consents").insert({ org_id: event.org_id, store_id: data.storeId, applicant_id: app.id, consent_type: "ai_notice", granted: true, consent_text: AI_NOTICE_TEXT, consent_version: AI_NOTICE_VERSION, source: "careers_form" });
    const { afterPublicApply } = await import("@/lib/sms-consent.server");
    await afterPublicApply(supabaseAdmin, app.id);
    let resumePath: string | null = null;
    let uploadToken: string | null = null;
    if (data.resumeFileName) {
      const ext = resumeExtension(data.resumeFileName);
      if (ext) {
        resumePath = `${event.org_id}/${app.id}/resume.${ext}`;
        const { data: signed } = await supabaseAdmin.storage.from("resumes").createSignedUploadUrl(resumePath);
        uploadToken = signed?.token ?? null;
        if (uploadToken) await supabaseAdmin.from("applications").update({ resume_path: resumePath, resume_file_name: data.resumeFileName }).eq("id", app.id);
      }
    }
    const { thankYouVideoUrl } = await import("@/lib/store-videos.server");
    return { token: app.status_token, resumePath, uploadToken, thankYouVideo: await thankYouVideoUrl(supabaseAdmin, event.org_id, data.storeId) };
  });

/** Store referral link: store info, open jobs and the store's employee names (names only) for "Who referred you?". */
export const getStoreReferral = createServerFn({ method: "GET" })
  .inputValidator((d: { token: string }) => z.object({ token: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: store } = await supabaseAdmin.from("dealerships").select("id, name, org_id, city, state").eq("referral_signup_token", data.token).maybeSingle();
    if (!store) return null;
    // Public page: never list employee names (the link is printed as a QR code).
    const [{ data: org }, { data: jobs }] = await Promise.all([
      supabaseAdmin.from("organizations").select("name, slug").eq("id", store.org_id).maybeSingle(),
      supabaseAdmin.from("jobs").select("id, title").eq("dealership_id", store.id).eq("status", "open").order("title"),
    ]);
    if (!org) return null;
    return { store: { name: store.name, city: store.city, state: store.state }, group: org.name, slug: org.slug, jobs: jobs ?? [] };
  });

const storeReferralSchema = z.object({
  token: z.string().uuid(), fullName: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200),
  phone: z.string().trim().max(30), jobId: z.string().uuid().or(z.literal("general")), referredBy: z.string().trim().min(2).max(120),
  resumeFileName: resumeFileNameSchema, website: z.string().max(0), smsConsent: z.boolean().optional(),
});

/** Saves a New applicant at the store with source Employee referral; links the referring employee only on an exact match. Texts only with consent. */
export const submitStoreReferral = createServerFn({ method: "POST" })
  .inputValidator((d: z.input<typeof storeReferralSchema>) => storeReferralSchema.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: store } = await supabaseAdmin.from("dealerships").select("id, org_id").eq("referral_signup_token", data.token).maybeSingle();
    if (!store) throw new Error("This referral link is no longer active.");
    let jobId: string;
    if (data.jobId === "general") {
      const { data: j, error } = await supabaseAdmin.rpc("store_general_job", { _store: store.id });
      if (error || !j) throw new Error("We couldn't start your application. Please try again.");
      jobId = j;
    } else {
      const { data: j } = await supabaseAdmin.from("jobs").select("id").eq("id", data.jobId).eq("dealership_id", store.id).eq("status", "open").maybeSingle();
      if (!j) throw new Error("That job is no longer open. Pick another or General Application.");
      jobId = j.id;
    }
    // Link only an exact, unambiguous match to an existing employee (this store first, then the group).
    // Never create employees from a public form: HR links unmatched names from the applicant's referral badge.
    const { matchTypedReferrer } = await import("@/lib/referrals");
    const { data: refs } = await supabaseAdmin.from("referrers").select("id, employee_name, store_id, active, referral_code").eq("org_id", store.org_id).eq("active", true).limit(5000);
    const all = refs ?? [];
    const referrerId = (matchTypedReferrer(data.referredBy, all.filter((r) => r.store_id === store.id)) ?? matchTypedReferrer(data.referredBy, all))?.id ?? null;
    const email = data.email.toLowerCase();
    const { data: candidate } = await supabaseAdmin.from("candidates").select("id").eq("org_id", store.org_id).eq("email", email).limit(1);
    let candidateId = candidate?.[0]?.id ?? null;
    if (!candidateId) {
      const { data: created, error } = await supabaseAdmin.from("candidates").insert({ org_id: store.org_id, full_name: data.fullName, email, phone: data.phone || null }).select("id").single();
      if (error) throw new Error("We couldn't save your application. Please try again.");
      candidateId = created.id;
    }
    const { recordSmsConsent } = await import("@/lib/sms-consent.server");
    await recordSmsConsent(supabaseAdmin, store.org_id, candidateId, data.smsConsent, data.phone, "referral_form");
    const general = data.jobId === "general";
    const { data: app, error } = await supabaseAdmin.from("applications").insert({
      org_id: store.org_id, job_id: jobId, dealership_id: store.id, full_name: data.fullName, email, phone: data.phone || null,
      candidate_id: candidateId, source: "referral", source_channel: "Employee referral", source_detail: data.referredBy,
      referrer_id: referrerId, referral_source: "link", referred_by_text: referrerId ? null : data.referredBy,
      ...(general ? { open_to_other_stores: true } : {}),
      profile: { sms_consent: data.smsConsent === true, ...(general ? { general_application: true } : {}) },
    }).select("id, status_token").single();
    if (error || !app) throw new Error("We couldn't save your application. Please try again.");
    await supabaseAdmin.from("application_events").insert({ org_id: store.org_id, application_id: app.id, kind: "applied", message: `Referred by ${data.referredBy} (store referral link)` });
    const { AI_NOTICE_TEXT, AI_NOTICE_VERSION } = await import("@/lib/ai-notice");
    await supabaseAdmin.from("applicant_consents").insert({ org_id: store.org_id, store_id: store.id, applicant_id: app.id, consent_type: "ai_notice", granted: true, consent_text: AI_NOTICE_TEXT, consent_version: AI_NOTICE_VERSION, source: "careers_form" });
    const { afterPublicApply } = await import("@/lib/sms-consent.server");
    await afterPublicApply(supabaseAdmin, app.id);
    let resumePath: string | null = null;
    let uploadToken: string | null = null;
    const ext = data.resumeFileName ? resumeExtension(data.resumeFileName) : null;
    if (ext) {
      resumePath = `${store.org_id}/${app.id}/resume.${ext}`;
      const { data: signed } = await supabaseAdmin.storage.from("resumes").createSignedUploadUrl(resumePath);
      uploadToken = signed?.token ?? null;
      if (uploadToken) await supabaseAdmin.from("applications").update({ resume_path: resumePath, resume_file_name: data.resumeFileName ?? null }).eq("id", app.id);
    }
    const { thankYouVideoUrl } = await import("@/lib/store-videos.server");
    return { token: app.status_token, resumePath, uploadToken, thankYouVideo: await thankYouVideoUrl(supabaseAdmin, store.org_id, store.id) };
  });
