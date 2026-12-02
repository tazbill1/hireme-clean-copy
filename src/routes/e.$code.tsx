import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type ReactNode } from "react";
import { CalendarDays, MapPin, ArrowRight, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { getEventLanding, readMyResume as readResume, recordEventVisit, submitEventApplication } from "@/lib/public.functions";
import { RESUME_ACCEPT } from "@/lib/resume-profile";
import { resumeExtension } from "@/lib/manual-candidate";
import { CAREERS_ORG_SLUG } from "@/lib/site";
import { rememberScan } from "@/lib/scan";
import { AI_NOTICE_TEXT } from "@/lib/ai-notice";
import { SmsConsentCheckbox } from "@/components/sms-consent-checkbox";
import { CareersShell } from "@/components/careers-shell";
import { InactiveScan } from "@/components/scan-redirect";
import { Logo } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { ThankYouVideo } from "@/components/thank-you-video";

const eventQuery = (code: string) => queryOptions({ queryKey: ["public-event", code], queryFn: () => getEventLanding({ data: { code } }) });

export const Route = createFileRoute("/e/$code")({
  loader: ({ params, context }) => context.queryClient.ensureQueryData(eventQuery(params.code)),
  head: ({ loaderData }) => {
    const title = loaderData ? `${loaderData.event.name} | ${loaderData.org.name} careers` : "Recruiting event unavailable | hireme";
    const description = loaderData ? `Meet ${loaderData.org.name} at ${loaderData.event.name}. Submit a general application or explore current openings.` : "This recruiting event is no longer available.";
    return { meta: [{ title }, { name: "description", content: description }, { property: "og:title", content: title }, { property: "og:description", content: description }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] };
  },
  component: EventPage,
  errorComponent: () => <InactiveScan orgSlug={CAREERS_ORG_SLUG} />,
  notFoundComponent: () => <InactiveScan orgSlug={CAREERS_ORG_SLUG} />,
});

function EventPage() {
  const { code } = Route.useParams();
  const { data } = useSuspenseQuery(eventQuery(code));
  const record = useServerFn(recordEventVisit);
  const submit = useServerFn(submitEventApplication);
  const [applying, setApplying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [thankYouVideo, setThankYouVideo] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [smsConsent, setSmsConsent] = useState(false);
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", department: "Any department", storeId: "", linkedinUrl: "", website: "" });
  useEffect(() => {
    if (!data) return;
    rememberScan(data.org.slug, data.event.code);
    try {
      const key = `event-visit:${data.event.code}`;
      let sessionId = sessionStorage.getItem(key);
      if (!sessionId) { sessionId = crypto.randomUUID(); sessionStorage.setItem(key, sessionId); }
      void record({ data: { code: data.event.code, sessionId } }).catch(() => {});
    } catch { /* Blocked storage: don't overcount rerenders. */ }
  }, [data, record]);

  if (!data) return <InactiveScan orgSlug={CAREERS_ORG_SLUG} />;
  const branded = data.org.slug === CAREERS_ORG_SLUG;
  const storeName = (id: string) => data.stores.find((s) => s.id === id)?.name ?? "";
  const field = (key: keyof typeof form, value: string) => setForm((prev) => ({ ...prev, [key]: value }));
  const wrap = (children: ReactNode) => branded ? <CareersShell>{children}</CareersShell> : <div className="min-h-screen bg-background"><header className="border-b px-5 py-5"><div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4"><Link to="/c/$orgSlug" params={{ orgSlug: data.org.slug }} className="text-xl font-semibold">{data.org.name}</Link><Logo className="h-6" /></div></header>{children}</div>;

  async function apply(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    if (file && (file.size > 10 * 1024 * 1024 || !resumeExtension(file.name))) return toast.error("Choose a PDF, Word file or photo of your resume, under 10 MB.");
    setBusy(true);
    try {
      const result = await submit({ data: { ...form, code: data.event.code, storeId: form.storeId || data.stores[0]?.id || "", resumeFileName: file?.name, smsConsent: smsConsent && !!form.phone.trim() } });
      if (file && result.resumePath && result.uploadToken) {
        const { error } = await supabase.storage.from("resumes").uploadToSignedUrl(result.resumePath, result.uploadToken, file);
        if (error) toast.error("Your application was received, but the resume upload failed. Please share it with the hiring team.");
        else void readResume({ data: { token: result.token } }).catch(() => {});
      } else if (file) toast.error("Your application was received, but your resume could not be uploaded.");
      setToken(result.token);
      setThankYouVideo(result.thankYouVideo);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Couldn't submit your application. Please try again."); }
    finally { setBusy(false); }
  }

  return wrap(<div className="mx-auto max-w-5xl px-5 py-8 sm:py-12">
    <p className={`text-sm font-semibold ${branded ? "text-abc-red" : "text-primary"}`}>{data.org.name}</p>
    <h1 className="mt-2 break-words text-3xl sm:text-4xl">{data.event.name}</h1>
    <div className="mt-4 flex flex-wrap gap-3 text-sm text-muted-foreground"><span className="flex items-center gap-2"><CalendarDays className="size-4" />{new Date(`${data.event.date}T12:00:00`).toLocaleDateString()}</span>{data.event.location && <span className="flex items-start gap-2"><MapPin className="size-4 shrink-0" /><span className="break-words">{data.event.location}</span></span>}</div>
    {token ? <section className="py-12"><CheckCircle2 className="size-10 text-primary" /><h2 className="mt-4 text-2xl">Your application is in!</h2><p className="mt-2 text-muted-foreground">The hiring team can now review your interests and experience.</p>{thankYouVideo && <div className="mt-6 max-w-xl"><ThankYouVideo url={thankYouVideo} storeName={storeName(form.storeId || data.stores[0]?.id || "")} /></div>}<Button asChild className="mt-5"><Link to="/status/$token" params={{ token }} search={{ welcome: true }}>View application<ArrowRight /></Link></Button></section> : <>
      {data.event.generalEnabled && data.stores.length > 0 && <section className="mt-8 border-y py-6">
        <h2 className="text-2xl">Find your place with us</h2><p className="mt-2 text-sm text-muted-foreground">Sales, service, parts, or something else — tell us what interests you.</p>
        {!applying ? <Button className={`mt-5 ${branded ? "bg-abc-red text-abc-white hover:bg-abc-red-dark" : ""}`} onClick={() => setApplying(true)}>General application<ArrowRight /></Button> : <form onSubmit={apply} className="mt-6 max-w-xl space-y-4">
          <div><Label htmlFor="event-name">Full name</Label><Input id="event-name" autoComplete="name" required minLength={2} maxLength={120} value={form.fullName} onChange={(e) => field("fullName", e.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2"><div><Label htmlFor="event-email">Email</Label><Input id="event-email" autoComplete="email" type="email" required maxLength={200} value={form.email} onChange={(e) => field("email", e.target.value)} /></div><div><Label htmlFor="event-phone">Phone (optional)</Label><Input id="event-phone" autoComplete="tel" type="tel" maxLength={30} value={form.phone} onChange={(e) => field("phone", e.target.value)} /></div></div>
          <div><Label htmlFor="event-department">Department of interest</Label><select id="event-department" className="h-11 w-full rounded-md border bg-background px-3 text-sm" value={form.department} onChange={(e) => field("department", e.target.value)}>{["Any department", "Sales", "Service / technicians", "Parts", "Office / administration"].map((value) => <option key={value}>{value}</option>)}</select></div>
          <div><Label htmlFor="event-store">Preferred store</Label><select id="event-store" required className="h-11 w-full rounded-md border bg-background px-3 text-sm" value={form.storeId || data.stores[0]?.id} onChange={(e) => field("storeId", e.target.value)}>{data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div><Label htmlFor="event-linkedin">LinkedIn profile (optional)</Label><Input id="event-linkedin" maxLength={300} value={form.linkedinUrl} onChange={(e) => field("linkedinUrl", e.target.value)} placeholder="https://linkedin.com/in/…" /></div>
          <div><Label htmlFor="event-resume">Resume (optional)</Label><Input id="event-resume" type="file" accept={RESUME_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
          <input type="text" tabIndex={-1} aria-hidden autoComplete="off" className="hidden" name="website" value={form.website} onChange={(e) => field("website", e.target.value)} />
          {form.phone.trim() && <SmsConsentCheckbox id="event-sms" checked={smsConsent} onChange={setSmsConsent} who={data.org.name} />}
          <p className="text-xs leading-relaxed text-muted-foreground">{AI_NOTICE_TEXT}</p>
          <div className="flex gap-2"><Button type="submit" disabled={busy} className={branded ? "bg-abc-red text-abc-white hover:bg-abc-red-dark" : ""}>{busy ? "Submitting…" : "Submit application"}</Button><Button variant="ghost" type="button" disabled={busy} onClick={() => setApplying(false)}>Cancel</Button></div>
        </form>}
      </section>}
      <section className="py-8"><h2 className="mb-4 text-2xl">Current openings</h2>{!data.jobs.length && <p className="text-sm text-muted-foreground">No specific openings listed for this event.</p>}<div className="grid gap-3 sm:grid-cols-2">{data.jobs.map((job) => <Button asChild variant="outline" key={job.id} className="h-auto min-w-0 justify-between whitespace-normal p-4 text-left"><Link to="/c/$orgSlug/jobs/$jobId" params={{ orgSlug: data.org.slug, jobId: job.id }} search={{ scan: data.event.code }}><span className="min-w-0"><strong className="block break-words">{job.title}</strong><span className="mt-1 block text-xs text-muted-foreground">{storeName(job.dealership_id)}</span></span><ArrowRight className="shrink-0" /></Link></Button>)}</div></section>
    </>}
  </div>);
}
