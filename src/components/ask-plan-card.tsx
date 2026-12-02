import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useOrg } from "@/lib/org";
import { manageAskPlan } from "@/lib/assistant-plans.functions";
import { needsRejectConfirm } from "@/lib/ask-actions";
import { planProgress, type PlanStepResult, type SavedAskPlan } from "@/lib/ask-plans";
import { cn } from "@/lib/utils";

export function AskPlanCard({ plan }: { plan: SavedAskPlan }) {
  const org = useOrg();
  const manage = useServerFn(manageAskPlan);
  const qc = useQueryClient();
  const [selected, setSelected] = useState(plan.steps.map((s) => s.actionId));
  const [status, setStatus] = useState("proposed");
  const [steps, setSteps] = useState<PlanStepResult[]>([]);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const reject = needsRejectConfirm(plan.steps.filter((s) => selected.includes(s.actionId)));
  const progress = planProgress(steps);
  async function run(operation: "read" | "approve" | "cancel") {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      let current = await manage({ data: { orgId: org.orgId, planId: plan.id, operation, selectedIds: selected, confirmRejection: sure } });
      setStatus(current.status); setSteps(current.steps);
      // Only persisted approval permits execution; a read never approves anything.
      while (["approved", "running"].includes(current.status)) {
        const next = current.steps.find((s) => ["proposed", "confirmed"].includes(s.status));
        if (!next) break;
        current = await manage({ data: { orgId: org.orgId, planId: plan.id, operation: "step", actionId: next.id, confirmRejection: true } });
        setStatus(current.status); setSteps(current.steps);
        if (current.steps.find((s) => s.id === next.id)?.status === "confirmed") { setError("This step is still being processed. Check progress before retrying."); break; }
      }
      if (operation !== "read" || current.status !== "proposed") await qc.invalidateQueries();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't finish this plan. Check progress before retrying."); }
    finally { lock.current = false; setBusy(false); }
  }
  useEffect(() => { void run("read"); }, [plan.id]);
  const pending = status === "proposed";
  return <div className="mt-2 min-w-0 space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
    <p className="text-xs font-semibold">Review before saving · {plan.steps.length} steps</p>
    <ul className="space-y-3">{plan.steps.map((action) => {
      const outcome = steps.find((s) => s.id === action.actionId);
      return <li key={action.actionId} className="flex min-w-0 items-start gap-2 text-sm">
        {pending ? <Checkbox className="mt-1" aria-label={`Include ${action.description}`} checked={selected.includes(action.actionId)} disabled={busy} onCheckedChange={(on) => setSelected((ids) => on ? [...ids, action.actionId] : ids.filter((id) => id !== action.actionId))} /> : outcome?.status === "done" ? <Check className="mt-1 size-4 shrink-0 text-primary" /> : outcome?.status === "failed" ? <X className="mt-1 size-4 shrink-0 text-destructive" /> : <span className="w-4 shrink-0" />}
        <div className="min-w-0 break-words [overflow-wrap:anywhere]"><p>{action.description}</p>{outcome && !pending && <p className={cn("mt-1 text-xs text-muted-foreground", outcome.status === "failed" && "text-destructive")}>{outcome.message}</p>}</div>
      </li>;
    })}</ul>
    {pending && reject && <label className="flex items-start gap-2 text-xs"><Checkbox checked={sure} disabled={busy} onCheckedChange={(on) => setSure(on === true)} />I'm sure — this is a "No" decision for these applicants.</label>}
    {!pending && status !== "cancelled" && <p role="status" className="text-xs font-medium">{progress.completed} of {progress.total} done{["done", "partly done"].includes(status) && ` · ${progress.succeeded} worked · ${progress.failed} failed`}</p>}
    {status === "cancelled" && <p className="text-xs">Cancelled — nothing was changed.</p>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {pending ? <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || !selected.length || (reject && !sure)} onClick={() => void run("approve")}>{busy && <Loader2 className="animate-spin" />}Approve all{selected.length !== plan.steps.length && ` (${selected.length})`}</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => void run("cancel")}>Cancel</Button></div> : ["approved", "running"].includes(status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("read")}>{busy && <Loader2 className="animate-spin" />}Check progress</Button>}
  </div>;
}