import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";
import { CheckCircle2, MapPin } from "lucide-react";
import { getStoreReferral, readMyResume as readResume, submitStoreReferral } from "@/lib/public.functions";
import { RESUME_ACCEPT } from "@/lib/resume-profile";
import { CAREERS_ORG_SLUG } from "@/lib/site";
import { AI_NOTICE_TEXT } from "@/lib/ai-notice";
import { SmsConsentCheckbox } from "@/components/sms-consent-checkbox";
import { CareersShell } from "@/components/careers-shell";
import { Logo } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { ThankYouVideo } from "@/components/thank-you-video";

const q = (token: string) => queryOptions({ queryKey: ["store-referral", token], queryFn: () => getStoreReferral({ data: { token } }) });

export const Route = createFileRoute("/refer/$token")({
  loader: ({ params, context }) => context.queryClient.ensureQueryData(q(params.token)),
  head: ({ loaderData }) => {
    const title = loaderData ? `Refer a friend to ${loaderData.store.name} | ${loaderData.group}` : "Referral link unavailable";
    const description = loaderData ? `Apply to ${loaderData.store.name} as an employee referral. Takes about a minute.` : "This referral link is no longer active.";
    return { meta: [{ title }, { name: "description", content: description }, { property: "og:title", content: title }, { property: "og:description", content: description }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] };
  },
  component: ReferPage,
  errorComponent: () => <p className="p-6">This referral link couldn't be loaded. Please try again.</p>,
});

function Shell({ slug, children }: { slug: string | null; children: ReactNode }) {
  if (slug === CAREERS_ORG_SLUG) return <CareersShell><div className="mx-auto max-w-lg px-5 py-8">{children}</div></CareersShell>;
  return <main className="min-h-dvh bg-muted px-5 py-8"><div className="mx-auto max-w-lg space-y-6"><Logo />{children}</div></main>;
}

function ReferPage() {
  const { token } = Route.useParams();
  const { data } = useSuspenseQuery(q(token));
  const submit = useServerFn(submitStoreReferral);
  const [f, setF] = useState({ fullName: "", email: "", phone: "", jobId: "", referredBy: "", website: "" });
  const [file, setFile] = useState<File | null>(null);
  const [smsConsent, setSmsConsent] = useState(false);
  const [thankYouVideo, setThankYouVideo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState(false);
  if (!data) return <Shell slug={null}><h1 className="text-2xl">This referral link is no longer active</h1><p className="text-muted-foreground">Ask the person who shared it for a new link.</p></Shell>;
  const sel = "h-11 w-full rounded-md border bg-background px-3 text-base";
  return (
    <Shell slug={data.slug}>
      <div className="space-y-6 rounded-2xl bg-background p-5 shadow-sm">
        <div>
          <p className="text-sm text-muted-foreground">{data.group}</p>
          <h1 className="text-3xl">{data.store.name}</h1>
          {(data.store.city || data.store.state) && <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="size-4" />{[data.store.city, data.store.state].filter(Boolean).join(", ")}</p>}
          <p className="mt-3">Someone who works here referred you. Apply in about a minute.</p>
        </div>
        {done ? (
          <div className="space-y-2 text-center"><CheckCircle2 className="mx-auto size-10 text-sapphire" /><h2 className="text-xl">Application received</h2><p className="text-muted-foreground">Thanks! The hiring team at {data.store.name} will reach out soon.</p></div>
        ) : (
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault(); setBusy(true); setError("");
            try {
              const r = await submit({ data: { token, ...f, resumeFileName: file?.name, smsConsent } });
              if (file && r.resumePath && r.uploadToken && !(await supabase.storage.from("resumes").uploadToSignedUrl(r.resumePath, r.uploadToken, file)).error) void readResume({ data: { token: r.token } }).catch(() => {});
              setDone(true);
              setThankYouVideo(r.thankYouVideo);
            } catch (err) { setError(err instanceof Error ? err.message : "Please check your details."); } finally { setBusy(false); }
          }}>
            <div className="space-y-1"><Label htmlFor="rb">Who referred you?</Label>
              <Input id="rb" required minLength={2} maxLength={120} placeholder="Employee's first and last name" value={f.referredBy} onChange={(e) => setF({ ...f, referredBy: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="fn">Your full name</Label><Input id="fn" required minLength={2} maxLength={120} autoComplete="name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="ph">Mobile phone</Label><Input id="ph" type="tel" required maxLength={30} autoComplete="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="em">Email</Label><Input id="em" type="email" required maxLength={200} autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="jb">Job</Label>
              <select id="jb" required className={sel} value={f.jobId} onChange={(e) => setF({ ...f, jobId: e.target.value })}>
                <option value="">Pick a job…</option><option value="general">General Application</option>
                {data.jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
              </select></div>
            <div className="space-y-1"><Label htmlFor="rs">Resume (optional)</Label><Input id="rs" type="file" accept={RESUME_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
            <input type="text" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
            <SmsConsentCheckbox id="refer-sms" checked={smsConsent} onChange={setSmsConsent} who={data.store.name} />
            <p className="text-xs text-muted-foreground">{AI_NOTICE_TEXT}</p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? "Sending…" : "Submit application"}</Button>
          </form>
        )}
      </div>
      {done && thankYouVideo && <ThankYouVideo url={thankYouVideo} storeName={data.store.name} />}
    </Shell>
  );
}
