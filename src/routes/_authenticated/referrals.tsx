import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Award, Copy, Plus, QrCode, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/lib/org";
import { canPostJobs } from "@/lib/jobs";
import { isTestName, sourceLabel } from "@/lib/display";
import { REFERRAL_CHANNEL, sourceMetrics, storeLeaderboard } from "@/lib/source-metrics";
import { AddCandidateDialog } from "@/components/add-candidate-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { QrCard } from "@/components/qr-card";

const TITLE = "Referrals | WerkandMe Hiring";
const DESC = "Store referral links and QR codes, referred applicants, and results by store and source.";

export const Route = createFileRoute("/_authenticated/referrals")({
  head: () => ({ meta: [{ title: TITLE }, { name: "description", content: DESC }, { property: "og:title", content: TITLE }, { property: "og:description", content: DESC }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: ReferralsPage,
});

const selectCls = "h-10 w-full rounded-md border bg-background px-2 text-sm";
const money = (n: number | null) => (n == null ? "—" : `$${Math.round(n).toLocaleString()}`);
const day = (d: string) => new Date(d).toLocaleDateString();

async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`); } catch { toast.message(text); }
}

type App = { id: string; full_name: string; status: string; source_channel: string | null; hired_at: string | null; dealership_id: string; job_id: string; created_at: string; referred_by_text: string | null; referrer_id: string | null };

function ReferralsPage() {
  const org = useOrg();
  const qc = useQueryClient();
  const isHr = org.isPlatformAdmin || canPostJobs(org.role);
  const manager = org.role === "dealer_manager" || org.role === "hiring_manager";
  const canView = isHr || manager || org.role === "regional_leader";
  const key = ["referrals", org.orgId];
  const { data, error: loadError } = useQuery({
    queryKey: key, enabled: canView,
    queryFn: async () => {
      const apps: App[] = [];
      for (let offset = 0; ; offset += 1000) {
        const r = await supabase.from("applications").select("id, full_name, status, source_channel, hired_at, dealership_id, job_id, created_at, referred_by_text, referrer_id")
          .eq("org_id", org.orgId).is("archived_at", null).order("created_at", { ascending: false }).range(offset, offset + 999);
        if (r.error) throw r.error;
        apps.push(...r.data);
        if (r.data.length < 1000) break;
      }
      const [stores, jobs, bonuses, spend, refs] = await Promise.all([
        supabase.from("dealerships").select("id, name, referral_signup_token").eq("org_id", org.orgId).order("name"),
        supabase.from("jobs").select("id, title, dealership_id, division, status").eq("org_id", org.orgId),
        supabase.from("referral_bonuses").select("applicant_id, amount, status").eq("org_id", org.orgId),
        supabase.from("source_spend").select("source, amount").eq("org_id", org.orgId),
        supabase.from("referrers").select("id, employee_name").eq("org_id", org.orgId).limit(5000),
      ]);
      if (stores.error || jobs.error) throw new Error("Could not load referrals");
      return { apps, stores: stores.data ?? [], jobs: jobs.data ?? [], bonuses: bonuses.data ?? [], spend: spend.data ?? [], refs: refs.data ?? [] };
    },
  });
  const [adding, setAdding] = useState(false);
  const [linkStore, setLinkStore] = useState("");
  const [qrOpen, setQrOpen] = useState(false);
  const [storeFilter, setStoreFilter] = useState(""), [division, setDivision] = useState("");
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  if (!canView) return <div className="p-2 text-muted-foreground">Referrals are managed by HR, recruiters, group admins and store managers.</div>;
  if (loadError) return <p role="alert" className="text-destructive">Could not load referrals. Please try again.</p>;
  if (!data) return <div className="text-muted-foreground">Loading...</div>;

  const storeName = new Map(data.stores.map((s) => [s.id, s.name]));
  const jobById = new Map(data.jobs.map((j) => [j.id, j]));
  const refName = new Map(data.refs.map((r) => [r.id, r.employee_name]));
  const divisions = [...new Set(data.jobs.map((j) => j.division).filter(Boolean))].sort();
  const real = data.apps.filter((a) => !isTestName(a.full_name));
  const filtered = real.filter((a) => (!storeFilter || a.dealership_id === storeFilter) && (!division || jobById.get(a.job_id)?.division === division));
  const referred = filtered.filter((a) => a.source_channel === REFERRAL_CHANNEL);
  const leaderboard = storeLeaderboard(filtered, data.stores.filter((s) => !storeFilter || s.id === storeFilter));
  const filteredAny = !!storeFilter || !!division;
  const sources = sourceMetrics(filtered, data.bonuses, filteredAny ? null : data.spend);
  const pickedStore = data.stores.find((s) => s.id === linkStore);
  const storeLink = pickedStore ? `${origin}/refer/${pickedStore.referral_signup_token}` : "";
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl">Referrals</h1>
        <div className="flex items-center justify-between gap-2">
          <Button asChild variant="outline"><Link to="/referral-bonus"><Award />Bonus Program</Link></Button>
          <Button onClick={() => setAdding(true)}><Plus />Add Referral</Button>
        </div>
      </div>

      <section className="space-y-3 rounded-2xl border bg-background p-4">
        <h2 className="text-lg font-semibold">Share a store referral link</h2>
        <p className="text-sm text-muted-foreground">Employees share it or put the QR code up. No login needed; the applicant types who referred them.</p>
        <select aria-label="Store for referral link" className={selectCls} value={linkStore} onChange={(e) => setLinkStore(e.target.value)}>
          <option value="">Pick a store…</option>{data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={!pickedStore} onClick={() => copy(storeLink, "Referral link")}><Copy />Copy link</Button>
          <Button variant="outline" disabled={!pickedStore} onClick={() => setQrOpen(true)}><QrCode />QR code</Button>
        </div>
      </section>

      <ApplicantLookup orgId={org.orgId} storeName={storeName} />

      <div className="grid grid-cols-2 gap-2">
        <select aria-label="Filter by store" className={selectCls} value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)}>
          <option value="">All stores</option>{data.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Filter by division" className={selectCls} value={division} onChange={(e) => setDivision(e.target.value)}>
          <option value="">All divisions</option>{divisions.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Referred applicants ({referred.length})</h2>
        <div className="divide-y rounded-2xl border bg-background">
          {referred.length === 0 && <p className="p-4 text-sm text-muted-foreground">No referrals yet. Share a store link to get started.</p>}
          {referred.map((a) => {
            const job = jobById.get(a.job_id);
            const by = a.referrer_id ? refName.get(a.referrer_id) : a.referred_by_text;
            return (
              <Link key={a.id} to="/applicants" search={{ applicant: a.id }} className="block min-w-0 p-3 hover:bg-muted">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 font-semibold">{a.full_name}</div>
                  <Badge variant={a.status === "hired" ? "default" : "secondary"} className="shrink-0 capitalize">{a.status.replace(/_/g, " ")}</Badge>
                </div>
                <div className="text-xs text-muted-foreground">{storeName.get(a.dealership_id) ?? "Store"} · {job?.title ?? "General Application"}</div>
                <div className="text-xs text-muted-foreground">Referred by {by ?? "—"} · {day(a.created_at)}</div>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Stores leaderboard</h2>
        <div className="rounded-2xl border bg-background p-3">
          <div className="grid grid-cols-[minmax(0,1fr)_3.5rem_3rem_3.5rem] gap-2 border-b pb-1 text-xs text-muted-foreground"><span>Store</span><span className="text-right">Referrals</span><span className="text-right">Hires</span><span className="text-right">Closing</span></div>
          {leaderboard.map((r, i) => (
            <div key={r.storeId} className="grid grid-cols-[minmax(0,1fr)_3.5rem_3rem_3.5rem] gap-2 py-1.5 text-sm">
              <span className="truncate">{i + 1}. {r.name}</span><span className="text-right">{r.referrals}</span><span className="text-right">{r.hires}</span><span className="text-right">{r.closing}%</span>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">All sources compared</h2>
        <p className="text-xs text-muted-foreground">Closing % = hires ÷ leads. Referral cost = bonuses owed or paid. Other sources use the monthly spend admins enter in Settings{filteredAny ? "; spend is group-wide, so it is left out when a store or division is picked" : ""}.</p>
        <div className="space-y-2">
          {sources.length === 0 && <p className="rounded-2xl border bg-background p-4 text-sm text-muted-foreground">No applicants yet.</p>}
          {sources.map((s) => (
            <div key={s.source} className={`rounded-2xl border bg-background p-3 ${s.source === REFERRAL_CHANNEL ? "border-sapphire" : ""}`}>
              <div className="font-semibold">{sourceLabel(s.source)}</div>
              <div className="mt-1 grid grid-cols-4 gap-1 text-center text-sm">
                <div><div className="text-lg font-semibold">{s.leads}</div><div className="text-xs text-muted-foreground">Leads</div></div>
                <div><div className="text-lg font-semibold">{s.hires}</div><div className="text-xs text-muted-foreground">Hires</div></div>
                <div><div className="text-lg font-semibold">{s.closing}%</div><div className="text-xs text-muted-foreground">Closing</div></div>
                <div><div className="text-lg font-semibold">{money(s.costPerHire)}</div><div className="text-xs text-muted-foreground">Cost/hire</div></div>
              </div>
            </div>
          ))}
        </div>
        {isHr && <Link to="/settings" search={{ tab: "referrals" }} className="inline-block text-sm text-sapphire underline">Add monthly spend</Link>}
      </section>

      <AddCandidateDialog mode="referral" open={adding} onOpenChange={setAdding} orgId={org.orgId} stores={data.stores}
        jobs={data.jobs.filter((j) => j.status === "open")} onCreated={refresh} />

      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Referral QR code: {pickedStore?.name}</DialogTitle></DialogHeader>
          {pickedStore && <QrCard name={pickedStore.name} link={storeLink} showLink caption={`Scans open the ${pickedStore.name} referral form.`}
            fileName={`${pickedStore.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-referral-qr.png`} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type Hit = { id: string; full_name: string; email: string; phone: string | null; dealership_id: string; source_channel: string | null; status: string; created_at: string; archived_at: string | null };

/** Looks across every applicant the person may see (all sources, stores, archived) by name, phone or email. Read-only. */
function ApplicantLookup({ orgId, storeName }: { orgId: string; storeName: Map<string, string> }) {
  const [term, setTerm] = useState(""), [debounced, setDebounced] = useState("");
  useEffect(() => { const t = setTimeout(() => setDebounced(term.trim()), 300); return () => clearTimeout(t); }, [term]);
  const conds = useMemo(() => {
    const clean = debounced.replace(/[,()%*\\]/g, " ").trim();
    if (clean.length < 2) return "";
    const digits = clean.replace(/\D/g, "");
    const c = [`full_name.ilike.%${clean}%`, `email.ilike.%${clean.toLowerCase()}%`];
    if (digits.length >= 4) c.push(`phone_norm.ilike.%${digits.slice(-10)}%`);
    return c.join(",");
  }, [debounced]);
  const { data: hits, isFetching } = useQuery({
    queryKey: ["referral-lookup", orgId, conds], enabled: !!conds,
    queryFn: async () => {
      const { data, error } = await supabase.from("applications").select("id, full_name, email, phone, dealership_id, source_channel, status, created_at, archived_at")
        .eq("org_id", orgId).or(conds).order("created_at", { ascending: false }).limit(25);
      if (error) throw error;
      return data as Hit[];
    },
  });
  return (
    <section className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Search all applicants" className="h-11 pl-9" placeholder="Has this person applied before? Name, phone or email" value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      {conds && (
        <div className="divide-y rounded-2xl border bg-background">
          {isFetching && !hits && <p className="p-3 text-sm text-muted-foreground">Searching…</p>}
          {hits?.length === 0 && <p className="p-3 text-sm text-muted-foreground">No past applicants match. Safe to add as new.</p>}
          {hits?.map((h) => (
            <Link key={h.id} to="/applicants" search={{ applicant: h.id }} className="block p-3 hover:bg-muted">
              <div className="flex justify-between gap-2"><span className="font-semibold">{h.full_name}</span><span className="text-xs capitalize text-muted-foreground">{h.archived_at ? "Archived" : h.status.replace(/_/g, " ")}</span></div>
              <div className="text-xs text-muted-foreground">{storeName.get(h.dealership_id) ?? "Store"} · {sourceLabel(h.source_channel)} · {day(h.created_at)}</div>
              <div className="truncate text-xs text-muted-foreground">{[h.email, h.phone].filter(Boolean).join(" · ")}</div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
