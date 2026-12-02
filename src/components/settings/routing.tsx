import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Route as RouteIcon } from "lucide-react";
import { useOrg } from "@/lib/org";
import { getRouting, saveRouting } from "@/lib/routing.functions";
import { FitScoringSettings } from "@/components/settings/fit-scoring";
import {
  anyRecruiterFirst,
  DEFAULT_HANDOFF_DAYS,
  handoffDays,
  MAX_HANDOFF_DAYS,
  MAX_OPEN_POOL_DAYS,
  openPoolDays,
  SCREEN_MODE_KEYS,
  SCREEN_MODES,
  wantsPersonMode,
  WANTS_PERSON_KEYS,
  WANTS_PERSON_MODES,
  type Routing,
  type ScreenMode,
} from "@/lib/routing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { offersNeedApproval, type Approvals } from "@/lib/approvals";
import { cleanStages, HIDEABLE_STAGES, MAX_STAGE_LABEL, stagesProblem, type StageSettings } from "@/lib/stages";
import { DEFAULT_STATUS_LABEL, STATUSES } from "@/lib/jobs";

type HideableStage = (typeof HIDEABLE_STAGES)[number];
import { cn } from "@/lib/utils";

/** Compare without the server-stamped "since" times. */
const plain = (r: Routing) => JSON.stringify(r, (k, v) => (k === "since" ? undefined : v));
const clampInt = (v: string, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function RoutingSettings() {
  const org = useOrg();
  const qc = useQueryClient();
  const get = useServerFn(getRouting);
  const save = useServerFn(saveRouting);
  const key = ["routing", org.orgId];
  const { data } = useQuery({ queryKey: key, queryFn: () => get({ data: { orgId: org.orgId } }) });
  const [r, setR] = useState<Routing>({});
  const [ap, setAp] = useState<Approvals>({});
  const [st, setSt] = useState<StageSettings>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) {
      setR(data.routing);
      setAp(data.approvals);
      setSt(data.stages);
    }
  }, [data]);
  const canEdit = !!data?.canEdit;
  const dirty = useMemo(
    () => !!data && (plain(r) !== plain(data.routing) || offersNeedApproval(ap) !== offersNeedApproval(data.approvals)
      || JSON.stringify(cleanStages(st)) !== JSON.stringify(cleanStages(data.stages))),
    [r, ap, st, data],
  );
  const group: ScreenMode = r.screenFirst?.mode ?? "manager";
  const modeName = (m: ScreenMode) => SCREEN_MODES[m].label;

  const setStore = (id: string, v: string) =>
    setR((cur) => {
      const stores = { ...(cur.stores ?? {}) };
      if (v === "") delete stores[id];
      else stores[id] = { ...stores[id], mode: v as ScreenMode };
      return { ...cur, stores };
    });
  const setJob = (id: string, v: string) =>
    setR((cur) => {
      const jobs = { ...(cur.jobs ?? {}) };
      if (v === "") delete jobs[id];
      else jobs[id] = { ...jobs[id], mode: v as ScreenMode };
      return { ...cur, jobs };
    });

  async function onSave() {
    setBusy(true);
    try {
      await save({ data: { orgId: org.orgId, routing: r, approvals: { offers: offersNeedApproval(ap) }, stages: cleanStages(st) } });
      toast.success("Applicant routing saved");
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ["stage-settings", org.orgId] });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  const stageProblem = stagesProblem(st);
  if (!data) return <p className="text-muted-foreground">Loading…</p>;
  const jobsAt = (storeId: string) => data.jobs.filter((j) => j.dealership_id === storeId);
  const select = "h-9 w-full rounded-md border bg-background px-2 text-sm sm:w-56";

  return (
    <div className="space-y-6 pb-24">
      <div>
        <h1 className="flex items-center gap-2 text-3xl">
          <RouteIcon className="size-7 text-sapphire" />
          Applicant routing
        </h1>
        <p className="text-muted-foreground">
          Decide who sees new applicants first, when they move on, whether offers need HR approval, what your stages are called, and who's alerted when someone asks for a person.{" "}
          {canEdit ? "" : "Only Recruiting/HR and group admins can make changes."}
        </p>
      </div>

      <section className="space-y-3 rounded-2xl bg-background p-5 shadow-sm">
        <h2 className="text-lg font-semibold">Who screens new applicants first?</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {SCREEN_MODE_KEYS.map((m) => (
            <label key={m} className={cn("flex cursor-pointer gap-3 rounded-xl border p-3 text-sm", group === m && "border-sapphire ring-1 ring-sapphire", !canEdit && "cursor-default")}>
              <input type="radio" name="screen-first" className="mt-1" disabled={!canEdit} checked={group === m}
                onChange={() => setR((cur) => ({ ...cur, screenFirst: { ...cur.screenFirst, mode: m } }))} />
              <span><b>{SCREEN_MODES[m].label}</b><br /><span className="text-muted-foreground">{SCREEN_MODES[m].help}</span></span>
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          With recruiter-first, managers can still open the applicant but aren't texted or given a to-do until the recruiter
          presses "Send to hiring manager" on the applicant. Only people who apply after you turn it on are affected.
        </p>

        <details className="rounded-xl border p-3" open={Object.keys(r.stores ?? {}).length + Object.keys(r.jobs ?? {}).length > 0}>
          <summary className="cursor-pointer text-sm font-semibold">Different for some stores or jobs</summary>
          <div className="mt-3 space-y-4">
            {data.stores.length === 0 && <p className="text-sm text-muted-foreground">No stores yet.</p>}
            {data.stores.map((s) => {
              const storeMode = r.stores?.[s.id]?.mode;
              const effective = storeMode ?? group;
              return (
                <div key={s.id} className="space-y-2 border-b pb-3 last:border-b-0">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="font-medium">{s.name}</span>
                    <select aria-label={`${s.name}: who screens first`} className={select} disabled={!canEdit}
                      value={storeMode ?? ""} onChange={(e) => setStore(s.id, e.target.value)}>
                      <option value="">Group setting ({modeName(group)})</option>
                      {SCREEN_MODE_KEYS.map((m) => <option key={m} value={m}>{modeName(m)}</option>)}
                    </select>
                  </div>
                  {jobsAt(s.id).map((j) => (
                    <div key={j.id} className="flex flex-col gap-2 pl-4 sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-sm text-muted-foreground">
                        {j.title}{j.hiring_manager?.trim() ? ` · ${j.hiring_manager.trim()}` : ""}
                      </span>
                      <select aria-label={`${j.title} at ${s.name}: who screens first`} className={select} disabled={!canEdit}
                        value={r.jobs?.[j.id]?.mode ?? ""} onChange={(e) => setJob(j.id, e.target.value)}>
                        <option value="">Store setting ({modeName(effective)})</option>
                        {SCREEN_MODE_KEYS.map((m) => <option key={m} value={m}>{modeName(m)}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </details>

        {anyRecruiterFirst(r) && (
          <label className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center">
            <span>If the recruiter hasn't acted, send applicants to the hiring manager after</span>
            <span className="flex items-center gap-2">
              <Input type="number" min={0} max={MAX_HANDOFF_DAYS} className="h-9 w-20" disabled={!canEdit}
                aria-label="Business days before hireme sends applicants to the hiring manager"
                value={handoffDays(r)}
                onChange={(e) => setR((cur) => ({ ...cur, handoffDays: clampInt(e.target.value, 0, MAX_HANDOFF_DAYS, DEFAULT_HANDOFF_DAYS) }))} />
              business days <span className="text-muted-foreground">(0 = never)</span>
            </span>
          </label>
        )}
      </section>

      <section className="space-y-3 rounded-2xl bg-background p-5 shadow-sm">
        <h2 className="text-lg font-semibold">Open to other stores</h2>
        <label className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center">
          <span>When nobody has touched an applicant, let other stores and Recruiting pick them up after</span>
          <span className="flex items-center gap-2">
            <Input type="number" min={1} max={MAX_OPEN_POOL_DAYS} className="h-9 w-20" disabled={!canEdit}
              aria-label="Business days before an untouched applicant opens to other stores"
              value={openPoolDays(r)}
              onChange={(e) => setR((cur) => ({ ...cur, openPoolDays: clampInt(e.target.value, 1, MAX_OPEN_POOL_DAYS, 3) }))} />
            business days
          </span>
        </label>
        <p className="text-xs text-muted-foreground">Business days are Monday to Friday, counted in each store's own time zone (set on the Stores page).</p>
      </section>

      <section className="space-y-3 rounded-2xl bg-background p-5 shadow-sm">
        <label className="flex items-start justify-between gap-4">
          <span>
            <span className="text-lg font-semibold">Offers and hires need HR approval</span>
            <br />
            <span className="text-sm text-muted-foreground">
              GMs and hiring managers press "Ask HR to approve" on the applicant. Until HR approves, they can't send an offer
              letter or move the applicant to Offer Pending or Hired. HR can always do it directly.
            </span>
          </span>
          <Switch aria-label="Offers and hires need HR approval" disabled={!canEdit} checked={offersNeedApproval(ap)}
            onCheckedChange={(c) => setAp({ offers: c })} />
        </label>
      </section>

      <section className="space-y-3 rounded-2xl bg-background p-5 shadow-sm">
        <h2 className="text-lg font-semibold">"Wants to talk with a person" alerts go to</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {WANTS_PERSON_KEYS.map((m) => (
            <label key={m} className={cn("flex cursor-pointer gap-3 rounded-xl border p-3 text-sm", wantsPersonMode(r) === m && "border-sapphire ring-1 ring-sapphire", !canEdit && "cursor-default")}>
              <input type="radio" name="wants-person" className="mt-1" disabled={!canEdit} checked={wantsPersonMode(r) === m}
                onChange={() => setR((cur) => ({ ...cur, wantsPerson: m }))} />
              <span><b>{WANTS_PERSON_MODES[m].label}</b><br /><span className="text-muted-foreground">{WANTS_PERSON_MODES[m].help}</span></span>
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-3 rounded-2xl bg-background p-5 shadow-sm">
        <h2 className="text-lg font-semibold">Stage names</h2>
        <p className="text-sm text-muted-foreground">
          Use your group's own words for each stage. Leave a box empty to keep the standard name. You can hide stages you
          don't use; a hidden stage still shows for anyone already in it. Timeline history and reports keep working either way.
        </p>
        <div className="space-y-2">
          {STATUSES.map((key) => (
            <div key={key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <span className="text-sm text-muted-foreground sm:w-56">{DEFAULT_STATUS_LABEL[key]}</span>
              <Input className="h-9 sm:max-w-xs" maxLength={MAX_STAGE_LABEL} disabled={!canEdit}
                aria-label={`Name for ${DEFAULT_STATUS_LABEL[key]}`} placeholder={DEFAULT_STATUS_LABEL[key]}
                value={st.labels?.[key] ?? ""}
                onChange={(e) => setSt((cur) => ({ ...cur, labels: { ...(cur.labels ?? {}), [key]: e.target.value } }))} />
              {(HIDEABLE_STAGES as readonly string[]).includes(key) && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={!canEdit} checked={!!st.hidden?.includes(key as HideableStage)}
                    onChange={(e) => setSt((cur) => {
                      const k = key as HideableStage;
                      const set = new Set(cur.hidden ?? []);
                      if (e.target.checked) set.add(k);
                      else set.delete(k);
                      return { ...cur, hidden: [...set] };
                    })} />
                  Hide
                </label>
              )}
            </div>
          ))}
        </div>
        {stageProblem && <p className="text-sm text-destructive">{stageProblem}</p>}
      </section>

      <FitScoringSettings />

      {canEdit && (
        <div data-sticky-save-bar className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] backdrop-blur md:left-64">
          <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 sm:gap-3">
            <span className="min-w-0 text-sm text-muted-foreground">{dirty ? "Unsaved changes" : ""}</span>
            <Button className="shrink-0" variant="ghost" disabled={!dirty || busy} onClick={() => { setR(data.routing); setAp(data.approvals); setSt(data.stages); }}>Discard</Button>
            <Button className="shrink-0" disabled={!dirty || busy || !!stageProblem} onClick={onSave}>{busy ? "Saving…" : "Save changes"}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
