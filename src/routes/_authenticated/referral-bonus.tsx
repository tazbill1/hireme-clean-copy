import { storeDate, storeDay } from "@/lib/store-dates";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/lib/org";
import { canPostJobs } from "@/lib/jobs";
import { Button } from "@/components/ui/button";

const TITLE = "Referral Bonus Program | WerkandMe Hiring";
const DESC = "Your group's employee referral bonus amounts, rules, and bonuses due for payroll.";

export const Route = createFileRoute("/_authenticated/referral-bonus")({
  head: () => ({ meta: [{ title: TITLE }, { name: "description", content: DESC }, { property: "og:title", content: TITLE }, { property: "og:description", content: DESC }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: BonusProgram,
});

const money = (n: number | null | undefined) => (n == null ? "—" : `$${Number(n).toLocaleString()}`);
const day = (d: string | null, timeZone?: string | null) => (d ? new Date(`${storeDate(d, timeZone)}T12:00:00`).toLocaleDateString() : "—");

function BonusProgram() {
  const org = useOrg();
  const qc = useQueryClient();
  const isHr = org.isPlatformAdmin || canPostJobs(org.role);
  const key = ["referral-bonus-program", org.orgId];
  const { data, error } = useQuery({ queryKey: key, queryFn: async () => {
    const [tiers, settings, bonuses, refs, apps, stores] = await Promise.all([
      supabase.from("referral_tiers").select("id, name, amount, covers, excludes, is_default, sort_order").eq("org_id", org.orgId).order("sort_order"),
      supabase.from("referral_settings").select("payout_days, full_time_only, require_before_hire, excluded_roles").eq("org_id", org.orgId).maybeSingle(),
      supabase.from("referral_bonuses").select("id, applicant_id, referrer_id, amount, due_date, status, paid_at, tier_name, ineligible_reason").eq("org_id", org.orgId).order("due_date"),
      supabase.from("referrers").select("id, employee_name, store_id").eq("org_id", org.orgId).limit(5000),
      supabase.from("applications").select("id, full_name, dealership_id").eq("org_id", org.orgId).not("hired_at", "is", null).limit(5000),
      supabase.from("dealerships").select("id, name, timezone").eq("org_id", org.orgId),
    ]);
    if (tiers.error || bonuses.error) throw new Error("load");
    return { tiers: tiers.data ?? [], settings: settings.data, bonuses: bonuses.data ?? [], refs: refs.data ?? [], apps: apps.data ?? [], stores: stores.data ?? [] };
  } });
  if (error) return <p role="alert" className="text-destructive">Could not load the bonus program. Please try again.</p>;
  if (!data) return <p className="text-muted-foreground">Loading...</p>;


  const ref = new Map(data.refs.map((r) => [r.id, r.employee_name]));
  const app = new Map(data.apps.map((a) => [a.id, a]));
  const store = new Map(data.stores.map((s) => [s.id, s.name]));
  const zones = new Map(data.stores.map(s => [s.id, s.timezone]));
  const todayFor = (id: string) => storeDay(Date.now(), zones.get(app.get(id)?.dealership_id ?? ""));
  const due = data.bonuses.filter((b) => b.status === "pending" && b.due_date && b.due_date <= todayFor(b.applicant_id));
  const upcoming = data.bonuses.filter((b) => b.status === "pending" && (!b.due_date || b.due_date > todayFor(b.applicant_id)));
  const paid = data.bonuses.filter((b) => b.status === "paid").sort((a, b) => (b.paid_at ?? "").localeCompare(a.paid_at ?? ""));
  const s = data.settings;

  async function setStatus(id: string, status: "paid" | "void" | "pending") {
    const { data: saved, error: e } = await supabase.from("referral_bonuses").update({ status, paid_at: status === "paid" ? new Date().toISOString() : null })
      .eq("id", id).eq("org_id", org.orgId).select("id").maybeSingle();
    if (e || !saved) return toast.error("Couldn't update the bonus.");
    toast.success(status === "paid" ? "Marked paid" : status === "void" ? "Marked void" : "Back to pending");
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["referrals", org.orgId] });
  }

  type B = (typeof data.bonuses)[number];
  const row = (b: B, actions: React.ReactNode, overdue = false) => {
    const a = app.get(b.applicant_id);
    return (
      <div key={b.id} className="space-y-1 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0"><div className="font-semibold">{ref.get(b.referrer_id) ?? "Employee"}</div>
            <div className="text-xs text-muted-foreground">Referred <Link to="/applicants" search={{ applicant: b.applicant_id }} className="text-sapphire underline">{a?.full_name ?? "applicant"}</Link>{a ? ` · ${store.get(a.dealership_id) ?? ""}` : ""}{b.tier_name ? ` · ${b.tier_name}` : ""}</div></div>
          <div className="shrink-0 text-right font-semibold">{money(b.amount)}</div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`text-xs ${overdue ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{b.status === "paid" ? `Paid ${day(b.paid_at, zones.get(a?.dealership_id ?? ""))}` : `Due ${day(b.due_date)}`}</span>
          {isHr && actions}
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2"><Link to="/referrals"><ArrowLeft />Referrals</Link></Button>
        <h1 className="text-3xl">Bonus Program</h1>
        <p className="text-sm text-muted-foreground">What employees earn when someone they refer is hired.</p>
      </div>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Bonus amounts</h2>
        <div className="divide-y rounded-2xl border bg-background">
          {data.tiers.length === 0 && <p className="p-3 text-sm text-muted-foreground">No bonus amounts set up yet.</p>}
          {data.tiers.map((t) => (
            <div key={t.id} className="flex items-baseline justify-between gap-2 p-3 text-sm">
              <div className="min-w-0"><div className="font-semibold">{t.name}</div><div className="text-xs text-muted-foreground">{t.is_default ? "Any other job" : t.covers.join(", ")}</div></div>
              <div className="text-lg font-semibold">{money(t.amount)}</div>
            </div>
          ))}
        </div>
        {s && <ul className="list-disc space-y-1 rounded-2xl border bg-background p-3 pl-7 text-sm">
          <li>Paid after the new hire has worked {s.payout_days} days.</li>
          {s.full_time_only && <li>Full-time hires only.</li>}
          {s.require_before_hire && <li>The referral must be recorded before the person is hired.</li>}
          {s.excluded_roles.length > 0 && <li>Not eligible to earn: {s.excluded_roles.join(", ")}.</li>}
          <li>No limit on how many people an employee can refer.</li>
        </ul>}
        {isHr && <Link to="/settings" search={{ tab: "referrals" }} className="inline-block text-sm text-sapphire underline">Change the program in Settings</Link>}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Bonuses due now ({due.length})</h2>
        <p className="text-xs text-muted-foreground">HR gets a bell alert when each bonus comes due.</p>
        <div className="divide-y rounded-2xl border bg-background">
          {due.length === 0 && <p className="p-3 text-sm text-muted-foreground">Nothing due right now.</p>}
          {due.map((b) => row(b, <div className="flex gap-1"><Button size="sm" onClick={() => setStatus(b.id, "paid")}>Mark paid</Button><Button size="sm" variant="ghost" onClick={() => setStatus(b.id, "void")}>Void</Button></div>, true))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Coming up ({upcoming.length})</h2>
        <div className="divide-y rounded-2xl border bg-background">
          {upcoming.length === 0 && <p className="p-3 text-sm text-muted-foreground">Bonuses appear here when a referred applicant is hired.</p>}
          {upcoming.map((b) => row(b, <Button size="sm" variant="ghost" onClick={() => setStatus(b.id, "void")}>Void (left early)</Button>))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Paid ({paid.length})</h2>
        <div className="divide-y rounded-2xl border bg-background">
          {paid.length === 0 && <p className="p-3 text-sm text-muted-foreground">No bonuses paid yet.</p>}
          {paid.map((b) => row(b, <Button size="sm" variant="ghost" onClick={() => setStatus(b.id, "pending")}>Undo</Button>))}
        </div>
      </section>
    </div>
  );
}
