import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, CircleHelp, RefreshCw, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { checkApplicantFitNow } from "@/lib/assistant.functions";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { aiScreeningFrom, DEFAULT_FIT_SCORING, finalFit, fitLabel, fitScoringFrom, NO_AI_SCREENING, savedFit, type AiScreening, type FitCutoffs, type FitScoring } from "@/lib/ai-fit";
import { cn } from "@/lib/utils";

export type FitView = FitScoring & { screening: AiScreening };

/** Label cutoffs plus the per-store AI screening switch. Missing or unreadable = every store OFF. */
export function useFitScoring(orgId: string): FitView {
  const { data } = useQuery({
    queryKey: ["fit-cutoffs", orgId],
    queryFn: async () => {
      const { data, error } = await supabase.from("messaging_settings").select("automations").eq("org_id", orgId).maybeSingle();
      if (error) return { ...DEFAULT_FIT_SCORING, screening: NO_AI_SCREENING };
      return { ...fitScoringFrom(data?.automations), screening: aiScreeningFrom(data?.automations) };
    },
    staleTime: 60e3,
  });
  return data ?? { ...DEFAULT_FIT_SCORING, screening: NO_AI_SCREENING };
}

const RESULT = {
  meets: { icon: Check, label: "Meets", cls: "text-sapphire" },
  not_met: { icon: X, label: "Not met", cls: "text-destructive" },
  unsure: { icon: CircleHelp, label: "Unknown", cls: "text-muted-foreground" },
} as const;

/** Pass the visibleFit() result; nothing shows for OFF stores, legacy results or unresolved checks. */
export function FitBadge({ fit, cutoffs = DEFAULT_FIT_SCORING, className }: { fit: unknown; cutoffs?: FitCutoffs; className?: string }) {
  const f = savedFit(fit);
  if (!f) return null;
  const { score } = finalFit(f, cutoffs);
  if (score === null) return null;
  const label = fitLabel(score, cutoffs);
  return (
    <span title={`AI screening for this job's required criteria: ${label}`}
      className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold",
        label === "Strong fit" ? "bg-success/30 text-navy" : label === "Worth a look" ? "bg-sapphire/10 text-sapphire" : "bg-secondary text-muted-foreground", className)}>
      Fit {score}
    </span>
  );
}

/** "Required criteria" on an applicant. Only rendered when the applicant's store has AI screening ON. */
export function FitCard({ appId, fit: raw, jobTitle, stale, cutoffs = DEFAULT_FIT_SCORING, onRefresh }: {
  appId: string;
  /** visibleFit() output for this applicant. */
  fit: unknown;
  cutoffs?: FitCutoffs;
  jobTitle: string;
  stale: boolean;
  onRefresh: () => void;
}) {
  const check = useServerFn(checkApplicantFitNow);
  const [busy, setBusy] = useState(false);
  const fit = savedFit(raw);
  const final = fit ? finalFit(fit, cutoffs) : null;

  async function run() {
    setBusy(true);
    try { await check({ data: { applicationId: appId } }); toast.success("Screening checked."); onRefresh(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't check."); }
    setBusy(false);
  }

  return (
    <div className="space-y-3 rounded-xl border bg-background p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Required criteria for {jobTitle || "this job"}</div>
          {final?.score != null ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-2"><span className="text-lg font-semibold">{final.score}</span><span className="text-muted-foreground">/ 100 · {fitLabel(final.score, cutoffs)}</span></div>
          ) : final?.status === "needs_review" ? (
            <div className="mt-0.5 text-muted-foreground">Needs review: some required criteria couldn't be confirmed</div>
          ) : (
            <div className="mt-0.5 text-muted-foreground">{busy ? "Checking…" : "Not checked yet"}</div>
          )}
          {final?.capped && <div className="text-xs text-muted-foreground">Held below "Worth a look" because a required criterion isn't met.</div>}
          {fit && stale && <div className="text-xs text-warning-foreground">The job's requirements or the resume changed since this check.</div>}
        </div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={run}>
          {fit ? <RefreshCw className={busy ? "animate-spin" : ""} /> : <Sparkles />}{fit ? "Check again" : "Check"}
        </Button>
      </div>
      {fit && fit.requirements.length > 0 && (
        <ul className="space-y-1">
          {fit.requirements.map((r) => {
            const R = RESULT[r.result] ?? RESULT.unsure;
            return (
              <li key={r.id} className="flex gap-2">
                <R.icon className={cn("mt-0.5 size-4 shrink-0", R.cls)} aria-label={R.label} />
                <span><span className="font-medium">{r.text}</span>{r.level === "nice" && <span className="text-xs text-muted-foreground"> (optional, not scored)</span>}{r.evidence ? <span className="text-muted-foreground"> · "{r.evidence}"</span> : null}</span>
              </li>
            );
          })}
        </ul>
      )}
      {fit && fit.confirm.length > 0 && (
        <div>
          <div className="mb-1 text-xs font-semibold">Confirm with the applicant</div>
          <ul className="list-disc space-y-0.5 pl-5">{fit.confirm.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        AI only checks the required criteria listed on this posting against the {fit?.had_resume ? "resume facts and " : ""}application answers. Unknown is not a failure. It never rejects or moves anyone; you decide.
      </p>
    </div>
  );
}
