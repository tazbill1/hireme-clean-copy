import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Sparkles } from "lucide-react";
import { useOrg } from "@/lib/org";
import { getFitScoring, saveFitScoring, saveStoreScreening } from "@/lib/fit-scoring.functions";
import { DEFAULT_FIT_SCORING, fitScoringProblem, type FitScoring } from "@/lib/ai-fit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

/** Settings > Applicant routing: per-store AI applicant screening switch and the label cutoffs. */
export function FitScoringSettings() {
  const org = useOrg();
  const qc = useQueryClient();
  const get = useServerFn(getFitScoring);
  const save = useServerFn(saveFitScoring);
  const toggle = useServerFn(saveStoreScreening);
  const key = ["fit-scoring", org.orgId];
  const { data } = useQuery({ queryKey: key, queryFn: () => get({ data: { orgId: org.orgId } }) });
  const [f, setF] = useState<FitScoring>(DEFAULT_FIT_SCORING);
  const [busy, setBusy] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  useEffect(() => { if (data) setF(data.scoring); }, [data]);
  if (!data) return null;
  const canEdit = data.canEdit;
  const dirty = f.strong !== data.scoring.strong || f.worth !== data.scoring.worth;
  const problem = fitScoringProblem(f);
  const num = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ["fit-cutoffs", org.orgId] });
  };

  async function onSave() {
    setBusy(true);
    try { await save({ data: { orgId: org.orgId, scoring: f } }); toast.success("Labels saved"); await refresh(); }
    catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  }
  async function onToggle(storeId: string, on: boolean) {
    setSwitching(storeId);
    try { await toggle({ data: { orgId: org.orgId, storeId, on } }); toast.success(on ? "AI applicant screening turned on" : "AI applicant screening turned off"); await refresh(); }
    catch (e) { toast.error((e as Error).message); }
    setSwitching(null);
  }

  return (
    <section className="space-y-4 rounded-2xl bg-background p-5 shadow-sm">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Sparkles className="size-5 text-sapphire" />AI applicant screening</h2>
        <p className="text-sm text-muted-foreground">
          Controls AI job-fit ratings and AI-based screening filters for each store. It's off unless you turn it on.
          When on, the AI only checks the <b>required</b> criteria listed on each job posting against new applicants' resume
          facts and application answers. Optional criteria are shown as evidence but never change a rating. Unknown is not a failure.
          It never rejects anyone or changes a stage; people decide.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Turning it on covers people who apply from then on (use Check on an applicant to screen someone earlier).
          Turning it off stops all AI ratings for that store and hides past ones. Penny's questions and answers, reminders,
          scheduling, standard job questions and reviewing applications yourself keep working either way.
        </p>
      </div>
      <ul className="divide-y rounded-xl border">
        {data.stores.length === 0 && <li className="p-3 text-sm text-muted-foreground">No stores yet.</li>}
        {data.stores.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 p-3 text-sm">
            <div className="min-w-0">
              <div className="truncate font-medium">{s.name}</div>
              <div className="text-xs text-muted-foreground">{s.since ? `On since ${new Date(s.since).toLocaleDateString()}` : "Off"}</div>
            </div>
            <Switch aria-label={`AI applicant screening for ${s.name}`} checked={!!s.since} disabled={!s.canEdit || switching === s.id}
              onCheckedChange={(c) => onToggle(s.id, c)} />
          </li>
        ))}
      </ul>
      {!canEdit && <p className="text-xs text-muted-foreground">Only Recruiting/HR with access to a store can change this.</p>}
      <div className="space-y-2">
        <div className="text-sm font-semibold">Labels</div>
        <p className="text-xs text-muted-foreground">The rating is the share of a job's required criteria the applicant clearly meets. If any required criterion is unknown, there's no rating, just "Needs review".</p>
        <label className="flex items-center justify-between gap-2 text-sm"><span>"Strong fit" starts at</span>
          <Input type="number" min={1} max={100} disabled={!canEdit} className="h-9 w-24" value={f.strong} onChange={(e) => setF({ ...f, strong: num(e.target.value, 1, 100) })} /></label>
        <label className="flex items-center justify-between gap-2 text-sm"><span>"Worth a look" starts at</span>
          <Input type="number" min={0} max={99} disabled={!canEdit} className="h-9 w-24" value={f.worth} onChange={(e) => setF({ ...f, worth: num(e.target.value, 0, 99) })} /></label>
        <p className="text-xs text-muted-foreground">Below "Worth a look" is "Weak fit". A required criterion that's clearly not met keeps someone below "Worth a look".</p>
      </div>
      {problem && <p className="text-sm text-destructive">{problem}</p>}
      {canEdit && (
        <div className="flex gap-2">
          <Button onClick={onSave} disabled={!dirty || !!problem || busy}>{busy ? "Saving…" : "Save labels"}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => setF(DEFAULT_FIT_SCORING)}>Use defaults</Button>
        </div>
      )}
    </section>
  );
}
