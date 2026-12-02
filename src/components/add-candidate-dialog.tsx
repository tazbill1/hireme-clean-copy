import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { parseResume, type ParsedResume } from "@/lib/assistant.functions";
import { imageMediaType, mergeResumeIntoProfile, RESUME_ACCEPT, resumeKind } from "@/lib/resume-profile";
import type { Json } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LINKEDIN_ERROR, normalizeLinkedInUrl } from "@/lib/linkedin";
import { SOURCE_CHANNELS } from "@/lib/sources";
import { referrerKey } from "@/lib/source-metrics-referrer";
import { RESUME_MAX_BYTES, resumeExtension, resumeStoragePath } from "@/lib/manual-candidate";
import { prepareManualResumeUpload, processManualCandidateResume } from "@/lib/manual-candidate.functions";
import { SmsConsentCheckbox } from "@/components/sms-consent-checkbox";

// Manual entry: no welcome text or confirmation email is sent (inserted directly, not via the apply flow).
export function AddCandidateDialog({ open, onOpenChange, orgId, stores, jobs, onCreated, mode }: {
  open: boolean; onOpenChange: (o: boolean) => void; orgId: string;
  stores: { id: string; name: string }[];
  jobs: { id: string; title: string; dealership_id: string }[];
  onCreated: () => void;
  /** "referral": General Application job option, source fixed to Employee referral, referring employee required. */
  mode?: "referral";
}) {
  const referral = mode === "referral";
  const empty = { first: "", last: "", email: "", phone: "", store: "", job: "", linkedin: "", notes: "", channel: referral ? "Employee referral" : "Manual entry", detail: "" };
  const [f, setF] = useState(empty);
  const [file, setFile] = useState<File | null>(null);
  const [smsConsent, setSmsConsent] = useState(false);
  const [savedAppId, setSavedAppId] = useState<string | null>(null);
  const [uploadedPath, setUploadedPath] = useState<string | null>(null);
  const prepareUpload = useServerFn(prepareManualResumeUpload);
  const processResume = useServerFn(processManualCandidateResume);
  const [busy, setBusy] = useState(false);
  // Carried over from the old "Add applicant" form: read the resume and fill in blanks.
  const parse = useServerFn(parseResume);
  const [reading, setReading] = useState(false);
  const [parsed, setParsed] = useState<ParsedResume | null>(null);
  const [over, setOver] = useState(false);
  const set = (k: keyof typeof empty, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === "store" ? { job: "" } : {}) }));
  // Warn (but still allow saving) when the email or phone matches someone already in this group.
  const [matches, setMatches] = useState<{ id: string; full_name: string }[]>([]);
  useEffect(() => {
    const email = f.email.trim().toLowerCase();
    const digits = f.phone.replace(/\D/g, "");
    const phone = digits.length >= 10 ? digits.slice(-10) : "";
    const conds = [/^\S+@\S+\.\S+$/.test(email) ? `email_norm.eq.${email}` : "", phone ? `phone_norm.eq.${phone}` : ""].filter(Boolean);
    if (!open || !conds.length) { setMatches([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.from("applications").select("id, full_name").eq("org_id", orgId).is("archived_at", null).or(conds.join(",")).limit(3);
      setMatches(data ?? []);
    }, 400);
    return () => clearTimeout(t);
  }, [f.email, f.phone, open, orgId]);
  const storeJobs = jobs.filter((j) => j.dealership_id === f.store);
  // Referral mode: suggest employees already on file for the picked store.
  const [employees, setEmployees] = useState<{ id: string; employee_name: string }[]>([]);
  useEffect(() => {
    if (!referral || !open || !f.store) { setEmployees([]); return; }
    void supabase.from("referrers").select("id, employee_name").eq("org_id", orgId).eq("store_id", f.store).eq("active", true).order("employee_name").limit(1000)
      .then(({ data }) => setEmployees(data ?? []));
  }, [referral, open, f.store, orgId]);

  function pick(fl: File | undefined) {
    setParsed(null);
    if (!fl) return setFile(null);
    if (!resumeExtension(fl.name)) return toast.error("Resume must be a PDF, Word file or photo (JPG, PNG, HEIC).");
    if (fl.size > RESUME_MAX_BYTES) return toast.error("That file is over 10 MB.");
    setFile(fl);
    void autofill(fl);
  }

  async function autofill(fl: File) {
    const lower = fl.name.toLowerCase();
    const kind = resumeKind(lower);
    if (!kind) return; // the reader handles PDF, Word .docx and photos
    setReading(true);
    try {
      const b64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] ?? ""); r.onerror = rej; r.readAsDataURL(fl); });
      const out = await parse({ data: { file: b64, mime: fl.type || (kind === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : kind === "image" ? imageMediaType(lower) : "application/pdf"),
        jobs: jobs.map((j) => ({ id: j.id, label: `${stores.find((s) => s.id === j.dealership_id)?.name ?? ""} · ${j.title}` })) } });
      setParsed(out);
      const [first = "", ...rest] = out.full_name.trim().split(/\s+/);
      const suggested = jobs.find((j) => j.id === out.suggested_job_id);
      setF((x) => ({ ...x,
        first: x.first || first, last: x.last || rest.join(" "), email: x.email || out.email.trim(), phone: x.phone || out.phone.trim(),
        ...(suggested && !x.job ? { store: suggested.dealership_id, job: suggested.id } : {}) }));
    } catch { toast.error("Couldn't read that resume. You can still fill the form in yourself."); }
    setReading(false);
  }

  async function save() {
    const first = f.first.trim(), last = f.last.trim(), email = f.email.trim().toLowerCase();
    if (!first || !last) return toast.error("First and last name are needed.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return toast.error("Enter a valid email.");
    if (!f.store) return toast.error("Pick a store.");
    if (!f.job) return toast.error("Pick a job.");
    if (referral && f.detail.trim().length < 2) return toast.error("Add the referring employee.");
    const linkedin = normalizeLinkedInUrl(f.linkedin);
    if (f.linkedin.trim() && !linkedin) return toast.error(LINKEDIN_ERROR);
    if (file && !resumeExtension(file.name)) return toast.error("Resume must be a PDF, Word file or photo (JPG, PNG, HEIC).");
    setBusy(true);
    try {
    const { data: u } = await supabase.auth.getUser();
    const uid = u.user?.id;
    if (!uid) { setBusy(false); return toast.error("Please sign in again."); }
    let jobId = f.job;
    if (jobId === "general") {
      const { data: g, error: ge } = await supabase.rpc("store_general_job", { _store: f.store });
      if (ge || !g) { setBusy(false); return toast.error("Couldn't set up General Application for this store."); }
      jobId = g;
    }
    let referrerId: string | null = null;
    if (referral) {
      const key = referrerKey(f.detail);
      referrerId = employees.find((e) => referrerKey(e.employee_name) === key)?.id ?? null;
      if (!referrerId) {
        // Saved so they get credit next time; only HR can add employees, otherwise the typed name still records credit.
        const { data: added } = await supabase.from("referrers").insert({ org_id: orgId, store_id: f.store, employee_name: f.detail.trim() }).select("id").maybeSingle();
        referrerId = added?.id ?? null;
      }
    }
    let applicationId = savedAppId;
    if (!applicationId) {
    const { data: candidate, error: candidateError } = await supabase.from("candidates").insert({
      org_id: orgId, full_name: `${first} ${last}`, email, phone: f.phone.trim() || null,
      sms_opt_in: smsConsent, sms_opt_in_at: smsConsent ? new Date().toISOString() : null,
      consent_source: "manual_entry",
    }).select("id").single();
    if (candidateError || !candidate) throw new Error(candidateError?.message ?? "Couldn't save.");
    const profile = { sms_consent: smsConsent, ...(f.job === "general" ? { general_application: true } : {}) };
    const { data: app, error } = await supabase.from("applications").insert({
      org_id: orgId, job_id: jobId, dealership_id: f.store,
      full_name: `${first} ${last}`, email, phone: f.phone.trim() || null,
      linkedin_url: linkedin, notes: f.notes.trim() || null, source: referral ? "referral" : "manual",
      ...(referral ? { referrer_id: referrerId, referred_by_text: f.detail.trim(), referral_source: "typed" } : {}),
      ...(f.job === "general" ? { open_to_other_stores: true } : {}),
      candidate_id: candidate.id,
      profile: (parsed ? mergeResumeIntoProfile(profile, parsed) : profile) as Json,
      source_channel: f.channel, source_detail: f.detail.trim() || null,
      created_manually: true, created_by: uid,
      ...(parsed ? { ai_summary: parsed.summary || null } : {}),
    }).select("id").single();
    if (error || !app) throw new Error(error?.message ?? "Couldn't save.");
    applicationId = app.id;
    setSavedAppId(app.id);
    // The database fills a hand-added "Company website" as Manual entry; keep what the recruiter picked.
    if (f.channel === "Company website") await supabase.from("applications").update({ source_channel: f.channel }).eq("org_id", orgId).eq("id", app.id);
    await supabase.from("application_events").insert({ org_id: orgId, application_id: app.id, kind: "manual", message: referral ? `Referral added by staff · referred by ${f.detail.trim()}` : parsed ? "Added manually from an uploaded resume" : "Added manually", actor_id: uid });
    }
    if (file) {
      const path = resumeStoragePath(orgId, applicationId, file.name);
      if (!path) throw new Error("Resume must be a PDF, Word file or photo (JPG, PNG, HEIC).");
      if (!uploadedPath) {
        const signed = await prepareUpload({ data: { orgId, applicationId, fileName: file.name } });
        const up = await supabase.storage.from("resumes").uploadToSignedUrl(signed.path, signed.token, file, file.type ? { contentType: file.type } : {});
        if (up.error) throw new Error(`Candidate saved, but the resume didn't upload. ${up.error.message}`);
        setUploadedPath(path);
      }
      const { data: linked, error: linkError } = await supabase.from("applications").update({ resume_path: path, resume_file_name: file.name }).eq("org_id", orgId).eq("id", applicationId).select("id").single();
      if (linkError || !linked) throw new Error(linkError?.message ?? "Candidate saved, but the resume couldn't be linked.");
      // Parsing/fit failure doesn't undo a successfully stored file, and never sends a message.
      const out = await processResume({ data: { orgId, applicationId } });
      if (out.read.outcome === "failed") toast.error(out.read.message ?? "Couldn't read the resume.");
      if (out.fit.outcome === "failed") toast.error(out.fit.message ?? "Couldn't check the fit.");
    }
    toast.success(`${first} ${last} added.`);
    setF(empty); setFile(null); setParsed(null); setSmsConsent(false); setSavedAppId(null); setUploadedPath(null); onOpenChange(false); onCreated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save.");
      onCreated();
    } finally { setBusy(false); }
  }

  const field = (k: keyof typeof empty, label: string, type = "text") => (
    <label className="block text-sm"><span className="font-medium">{label}</span>
      <Input type={type} value={f[k]} onChange={(e) => set(k, e.target.value)} /></label>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => { if (busy) return; if (!o) { setF(empty); setFile(null); setParsed(null); setSmsConsent(false); setSavedAppId(null); setUploadedPath(null); } onOpenChange(o); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{referral ? "Add referral" : "Add candidate"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <fieldset disabled={busy || savedAppId !== null} className="space-y-3 border-0 p-0">
          <div className="grid grid-cols-2 gap-3">{field("first", "First name")}{field("last", "Last name")}</div>
          {field("email", "Email", "email")}
          {field("phone", "Phone", "tel")}
          <SmsConsentCheckbox id="manual-sms" checked={smsConsent} onChange={setSmsConsent} who={stores.find((s) => s.id === f.store)?.name ?? "the hiring team"} />
          {matches.length > 0 && (
            <div className="rounded-xl bg-warning/20 p-3 text-sm text-warning-foreground">
              This email or phone matches someone already in your group:{" "}
              {matches.map((m, i) => <span key={m.id}>{i > 0 && ", "}<Link to="/applicants" search={{ applicant: m.id }} onClick={() => onOpenChange(false)} className="font-semibold underline">{m.full_name}</Link></span>)}
              . You can still save.
            </div>
          )}
          <label className="block text-sm"><span className="font-medium">Store</span>
            <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.store} onChange={(e) => set("store", e.target.value)}>
              <option value="">Pick a store...</option>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
          <label className="block text-sm"><span className="font-medium">Job</span>
            <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.job} disabled={!f.store} onChange={(e) => set("job", e.target.value)}>
              <option value="">{f.store ? (storeJobs.length || referral ? "Pick a job..." : "No jobs at this store") : "Pick a store first"}</option>
              {referral && f.store && <option value="general">General Application</option>}
              {storeJobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
            </select></label>
          {field("linkedin", "LinkedIn URL (optional)", "url")}
          <label className="block text-sm"><span className="font-medium">Notes (optional)</span>
            <Textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
          {referral ? (<>
            <div className="text-sm"><span className="font-medium">Source</span><div className="mt-1 rounded-md border bg-muted px-2 py-2">Employee referral</div></div>
            <label className="block text-sm"><span className="font-medium">Referring employee</span>
              <Input list="referring-employees" required value={f.detail} placeholder={f.store ? "Start typing a name" : "Pick a store first"} onChange={(e) => set("detail", e.target.value)} />
              <datalist id="referring-employees">{employees.map((e) => <option key={e.id} value={e.employee_name} />)}</datalist></label>
          </>) : (<>
          <label className="block text-sm"><span className="font-medium">Source (optional)</span>
            <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={f.channel} onChange={(e) => set("channel", e.target.value)}>
              {SOURCE_CHANNELS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select></label>
          {field("detail", "Source detail (optional)")}
          </>)}
          <label className={over ? "block rounded-md bg-accent text-sm" : "block text-sm"}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}>
            <span className="font-medium">Resume (optional)</span>
            <Input type="file" accept={RESUME_ACCEPT} onChange={(e) => pick(e.target.files?.[0])} />
            <span className="text-xs text-muted-foreground">PDF, Word or a photo of a paper resume, up to 10 MB. Drop one here and we'll fill in the blanks.</span></label>
          {reading && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Reading {file?.name}...</div>}
          {parsed && !reading && (
            <div className="space-y-1 rounded-xl bg-accent p-3 text-sm">
              <div className="flex items-center gap-2"><Sparkles className="size-4 text-sapphire" />Filled in from {file?.name}. Check it over, then save.</div>
              {(parsed.current_title || parsed.years_experience != null || parsed.certifications.length > 0) && (
                <div className="text-xs text-muted-foreground">{[parsed.current_title, parsed.years_experience != null ? `${parsed.years_experience} yrs experience` : "", parsed.certifications.join(", ")].filter(Boolean).join(" · ")}</div>)}
              {parsed.summary && <p className="text-xs">{parsed.summary}</p>}
            </div>
          )}
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => { setF(empty); setFile(null); setParsed(null); setSmsConsent(false); setSavedAppId(null); setUploadedPath(null); onOpenChange(false); }}>Cancel</Button>
            <Button onClick={save} disabled={busy || reading}>{busy && <Loader2 className="animate-spin" />}{referral ? "Save referral" : "Save candidate"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
