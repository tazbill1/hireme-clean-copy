import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Plus, QrCode, Pencil, CalendarDays, MapPin, ArrowUpRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/lib/org";
import { coveredEventStores, eventScopeOptions, canEditEventScope } from "@/lib/event-coverage";
import { Checkbox } from "@/components/ui/checkbox";
import { SITE_URL } from "@/lib/site";
import { eventResults } from "@/lib/event-results";
import { STATUS_LABEL } from "@/lib/jobs";
import { scanLink } from "@/lib/scan";
import { QrCard } from "@/components/qr-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const TITLE = "Recruiting events | WerkandMe Hiring";
const DESC = "Hiring events with their own QR codes, applicants and hires.";

export const Route = createFileRoute("/_authenticated/events")({
  head: () => ({ meta: [{ title: TITLE }, { name: "description", content: DESC }, { property: "og:title", content: TITLE }, { property: "og:description", content: DESC }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: EventsPage,
});

type Ev = { id: string; name: string; event_date: string; location: string | null; store_id: string | null; job_id: string | null; code: string; is_active: boolean; coverage_mode: string; covered_store_ids: string[]; region_id: string | null; general_application_enabled: boolean };
const EMPTY = { id: "", name: "", event_date: "", location: "", store_id: "", job_id: "", coverage_mode: "stores", covered_store_ids: [] as string[], region_id: "", general_application_enabled: true };

function EventsPage() {
  const org = useOrg();
  const qc = useQueryClient();

  const key = ["recruiting-events", org.orgId];
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const [ev, stores, jobs, counts, regions, options, applicants, visits] = await Promise.all([
        supabase.from("recruiting_events").select("id, name, event_date, location, store_id, job_id, code, is_active, coverage_mode, covered_store_ids, region_id, general_application_enabled").eq("org_id", org.orgId).order("event_date", { ascending: false }),
        supabase.from("dealerships").select("id, name, region_id").eq("org_id", org.orgId).order("name"),
        supabase.from("jobs").select("id, title, dealership_id, status").eq("org_id", org.orgId),
        supabase.from("applicant_scan_counts").select("event_id, store_id, applicants, hires").eq("org_id", org.orgId).eq("kind", "event"),
        supabase.from("regions").select("id, name").eq("org_id", org.orgId).order("name"),
        supabase.rpc("event_coverage_options", { _org: org.orgId }),
        supabase.from("applications").select("id, full_name, status, created_at, dealership_id, job_id, recruiting_event_id").eq("org_id", org.orgId).not("recruiting_event_id", "is", null).is("archived_at", null).is("merged_into_id", null).order("created_at", { ascending: false }),
        supabase.from("recruiting_event_visit_counts").select("event_id, visits").eq("org_id", org.orgId),
      ]);
      if (ev.error || stores.error || jobs.error || counts.error || regions.error || options.error || applicants.error || visits.error) throw new Error("Couldn't load recruiting events.");
      const raw = options.data as { group_allowed?: boolean; region_ids?: string[] } | null;
      const user = (await supabase.auth.getUser()).data.user;
      const trafficAllowed = await Promise.all((ev.data ?? []).map(async (event) => {
        if (!user) return { id: event.id, allowed: false };
        const check = await supabase.rpc("can_read_event_traffic", { _event: event.id, _uid: user.id });
        return { id: event.id, allowed: !check.error && check.data === true };
      }));
      return { trafficAllowed, applicants: applicants.data ?? [], visits: visits.data ?? [], regions: regions.data ?? [], options: eventScopeOptions({ group_allowed: raw?.group_allowed === true, region_ids: raw?.region_ids ?? [] }, regions.data ?? []), events: (ev.data ?? []) as Ev[], stores: stores.data ?? [], jobs: jobs.data ?? [], counts: counts.data ?? [] };
    },
  });
  const [draft, setDraft] = useState<typeof EMPTY | null>(null);
  const [qrFor, setQrFor] = useState<Ev | null>(null);
  const origin = SITE_URL;
  const [detail, setDetail] = useState<Ev | null>(null);
  const [saving, setSaving] = useState(false);
  const results = (ev: Ev) => {
    const apps = (data?.applicants ?? []).filter((a) => a.recruiting_event_id === ev.id);
    const fullScope = data?.trafficAllowed.some((check) => check.id === ev.id && check.allowed) === true;
    const visits = fullScope ? data?.visits.find((v) => v.event_id === ev.id)?.visits ?? 0 : null;
    return { apps, visits, ...eventResults(apps, visits) };
  };
  const stores = data?.stores ?? [];
  const storeName = (id: string | null) => (id ? stores.find((s) => s.id === id)?.name ?? "Store" : "Group-wide");
  const jobTitle = (id: string | null) => (id ? data?.jobs.find((j) => j.id === id)?.title ?? "Job" : "All jobs");

  const coverage = (ev: Ev) => ev.coverage_mode === "region" ? data?.regions.find((r) => r.id === ev.region_id)?.name ?? "Region" : ev.coverage_mode === "group" || (ev.coverage_mode === "legacy" && !ev.store_id) ? "Group-wide" : coveredEventStores(ev, stores).map((s) => s.name).join(", ");
  const scope = draft ? { ...draft, region_id: draft.region_id || null, store_id: draft.store_id || null } : null;
  const covered = scope ? coveredEventStores(scope, stores) : [];
  const canCreate = org.isPlatformAdmin || ["group_admin", "recruiter", "dealer_manager", "hiring_manager"].includes(org.role);
  const canEdit = (ev: Ev) => !!data && canEditEventScope(ev, stores, data.options, org.role, org.isPlatformAdmin);
  const edit = (ev: Ev) => setDraft({ id: ev.id, name: ev.name, event_date: ev.event_date, location: ev.location ?? "", store_id: ev.store_id ?? "", job_id: ev.job_id ?? "", coverage_mode: ev.coverage_mode, covered_store_ids: ev.covered_store_ids, region_id: ev.region_id ?? "", general_application_enabled: ev.general_application_enabled });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    if (!draft.name.trim() || !draft.event_date) return toast.error("Name and date are needed.");
    if (draft.coverage_mode === "stores" && !draft.covered_store_ids.length) return toast.error("Pick one of your stores.");
    if (draft.coverage_mode === "region" && !draft.region_id) return toast.error("Pick a region.");
    const payload = {
      org_id: org.orgId, name: draft.name.trim(), event_date: draft.event_date, location: draft.location.trim() || null,
      store_id: draft.coverage_mode === "legacy" ? draft.store_id || null : draft.coverage_mode === "stores" && draft.covered_store_ids.length === 1 ? draft.covered_store_ids[0] ?? null : null, job_id: draft.job_id || null,
      coverage_mode: draft.coverage_mode, covered_store_ids: draft.covered_store_ids, region_id: draft.region_id || null, general_application_enabled: draft.general_application_enabled,
    };
    setSaving(true);
    const { data: saved, error } = draft.id
      ? await supabase.from("recruiting_events").update(payload).eq("id", draft.id).eq("org_id", org.orgId).select("id").maybeSingle()
      : await supabase.from("recruiting_events").insert(payload).select("id, code").single();
    setSaving(false);
    if (error || !saved) return toast.error(error?.message ?? "You can't change this event.");
    toast.success(draft.id ? "Event updated." : "Event added. Your event page and QR code are ready.");
    setDraft(null); qc.invalidateQueries({ queryKey: key });
  }
  async function toggle(ev: Ev, on: boolean) {
    const { data: saved, error } = await supabase.from("recruiting_events").update({ is_active: on }).eq("id", ev.id).select("id").maybeSingle();
    if (error || !saved) return toast.error(error?.message ?? "You can't change this event.");
    qc.invalidateQueries({ queryKey: key });
  }

  const draftJobs = (data?.jobs ?? []).filter((j) => j.status === "open" && covered.some((s) => s.id === j.dealership_id));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">Recruiting events</h1>

        </div>
        {canCreate && <Button disabled={isLoading || !!error} onClick={() => setDraft({ ...EMPTY })}><Plus />Add event</Button>}
      </div>
      <div className="grid gap-3">
        {!data?.events.length && <div className="border-y py-12 text-center text-muted-foreground">{error ? "Couldn't load events." : isLoading ? "Loading…" : "No events yet."}</div>}
        {data?.events.map((ev) => { const r = results(ev); return (
          <article key={ev.id} className="min-w-0 rounded-lg border bg-background p-4">
            <Button variant="ghost" className="mb-2 h-auto w-full justify-between gap-3 whitespace-normal p-0 text-left hover:bg-transparent" onClick={() => setDetail(ev)}>
              <span className="min-w-0 break-words text-lg font-semibold">{ev.name}</span><ArrowUpRight className="shrink-0" />
            </Button>
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5"><CalendarDays className="size-4" />{new Date(`${ev.event_date}T12:00:00`).toLocaleDateString()}</span>
              <span className="flex min-w-0 items-start gap-1.5"><MapPin className="size-4 shrink-0" /><span className="break-words">{ev.location || "Location not set"}</span></span>
            </div>
            <p className="mt-2 break-words text-xs text-muted-foreground">{coverage(ev)}</p>
            <div className="my-4 grid grid-cols-3 divide-x border-y py-3 text-center">
              <div><strong className="block text-xl">{r.visits ?? "—"}</strong><span className="text-xs text-muted-foreground">Visits</span></div>
              <div><strong className="block text-xl">{r.applicants}</strong><span className="text-xs text-muted-foreground">Applicants</span></div>
              <div><strong className="block text-xl">{r.hires}</strong><span className="text-xs text-muted-foreground">Hires</span></div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm"><Switch aria-label={`Active ${ev.name}`} disabled={!canEdit(ev)} checked={ev.is_active} onCheckedChange={(on) => toggle(ev, on)} />{ev.is_active ? "Active" : "Inactive"}</label>
              <div className="flex gap-2">{canEdit(ev) && <Button size="icon" variant="outline" aria-label={`Edit ${ev.name}`} onClick={() => edit(ev)}><Pencil /></Button>}<Button size="sm" variant="outline" onClick={() => setQrFor(ev)}><QrCode />QR code</Button></div>
            </div>
          </article>
        ); })}
      </div>
      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle className="pr-6 break-words">{detail?.name}</DialogTitle></DialogHeader>
          {detail && (() => { const r = results(detail); return <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{detail.event_date} · {detail.location || "Location not set"}</p>
            <div className="grid grid-cols-2 gap-3 border-y py-4">{[["Visits", r.visits ?? "—"], ["Applicants", r.applicants], ["Hires", r.hires], ["Application rate", r.conversion === null ? "—" : `${r.conversion}%`]].map(([label, value]) => <div key={label}><div className="text-2xl font-semibold">{value}</div><div className="text-sm text-muted-foreground">{label}</div></div>)}</div>
            <p className="text-xs text-muted-foreground">Visits tracked from this update. {r.visits === null ? "Traffic is available to staff covering the entire event. Applicant results show your assigned stores only." : "One visit per browser session."}</p>
            <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setQrFor(detail)}><QrCode />QR code</Button><Button asChild variant="outline"><Link to="/e/$code" params={{ code: detail.code }} target="_blank">View event page<ArrowUpRight /></Link></Button></div>
            <h3 className="font-semibold">Applicants</h3>
            {!r.apps.length && <p className="py-4 text-sm text-muted-foreground">No applications from this event yet.</p>}
            <div className="divide-y">{r.apps.map((app) => <Button key={app.id} asChild variant="ghost" className="h-auto w-full justify-start whitespace-normal px-0 py-3"><Link to="/applicants" search={{ applicant: app.id, tests: "1" }}><div className="min-w-0 text-left"><p className="break-words font-semibold">{app.full_name}</p><p className="text-xs text-muted-foreground">{jobTitle(app.job_id)} · {storeName(app.dealership_id)}</p><p className="mt-1 text-xs">{STATUS_LABEL[app.status]} · {new Date(app.created_at).toLocaleDateString()}</p></div><ArrowUpRight className="ml-auto shrink-0" /></Link></Button>)}</div>
          </div>; })()}
        </DialogContent>
      </Dialog>

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{draft?.id ? "Edit event" : "Add event"}</DialogTitle></DialogHeader>
          {draft && (
            <form onSubmit={save} className="space-y-3">
              <label className="block text-sm"><span className="font-medium">Name</span><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
              <label className="block text-sm"><span className="font-medium">Date</span><Input type="date" value={draft.event_date} onChange={(e) => setDraft({ ...draft, event_date: e.target.value })} /></label>
              <label className="block text-sm"><span className="font-medium">Location (optional)</span><Input value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} /></label>
              <label className="block text-sm"><span className="font-medium">Store</span>
                <select aria-label="Event coverage" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={draft.coverage_mode === "legacy" ? draft.store_id ? "stores" : "group" : draft.coverage_mode} onChange={(e) => setDraft({ ...draft, coverage_mode: e.target.value, covered_store_ids: [], region_id: "", job_id: "" })}>
                  <option value="stores">Specific stores</option>
                  {(data?.options.regions.length ?? 0) > 0 && <option value="region">Whole region</option>}
                  {data?.options.group && <option value="group">Group-wide (all stores)</option>}
                </select></label>
              {(draft.coverage_mode === "stores" || (draft.coverage_mode === "legacy" && !!draft.store_id)) && <div className="max-h-40 space-y-2 overflow-y-auto rounded-md border p-3">{stores.map((s) => <label key={s.id} className="flex items-center gap-2 text-sm"><Checkbox aria-label={s.name} checked={draft.covered_store_ids.includes(s.id)} onCheckedChange={(on) => setDraft({ ...draft, coverage_mode: "stores", job_id: "", covered_store_ids: on ? [...draft.covered_store_ids, s.id] : draft.covered_store_ids.filter((id) => id !== s.id) })} />{s.name}</label>)}</div>}
              {draft.coverage_mode === "region" && <select aria-label="Event region" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={draft.region_id} onChange={(e) => setDraft({ ...draft, region_id: e.target.value, job_id: "" })}><option value="">Pick a region...</option>{data?.options.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
              <label className="block text-sm"><span className="font-medium">Job (optional)</span>
                <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={draft.job_id} onChange={(e) => setDraft({ ...draft, job_id: e.target.value })}>
                  <option value="">All covered openings</option>
                  {draftJobs.map((j) => <option key={j.id} value={j.id}>{`${storeName(j.dealership_id)} · ${j.title}`}</option>)}
                </select></label>
              <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm"><span>Accept general applications</span><Switch aria-label="Accept general applications" checked={draft.general_application_enabled} onCheckedChange={(on) => setDraft({ ...draft, general_application_enabled: on })} /></label>
              <Button type="submit" className="w-full" disabled={saving}>{saving ? "Saving…" : draft.id ? "Save changes" : "Create event"}</Button>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!qrFor} onOpenChange={(o) => !o && setQrFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>QR code: {qrFor?.name}</DialogTitle></DialogHeader>
          {qrFor && <QrCard name={qrFor.name} link={scanLink(origin, "event", qrFor.code)} showLink
            caption=""
            fileName={`${qrFor.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-event-qr.png`} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
