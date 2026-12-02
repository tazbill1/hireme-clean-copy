import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useOrg } from "@/lib/org";
import { askNudges, respondAskNudge } from "@/lib/assistant-nudges.functions";
import { Button } from "@/components/ui/button";
import type { AskMsg } from "@/components/ask-chat";

export function AskNudges({ onPropose }: { onPropose: (message: AskMsg) => void }) {
  const org = useOrg(); const load = useServerFn(askNudges); const respond = useServerFn(respondAskNudge); const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ["ask-nudges", org.orgId], queryFn: () => load({ data: { orgId: org.orgId, refresh: true } }), staleTime: 0, refetchOnMount: "always" });
  async function choose(id: string, response: "do" | "snooze" | "dismiss") {
    setBusy(id); setError(null);
    try {
      const result = await respond({ data: { orgId: org.orgId, id, response } });
      if (response === "do") onPropose({ role: "assistant", content: result.reply, actions: result.actions.length ? result.actions : undefined, plan: result.plan, actionState: result.actions.length ? "pending" : undefined });
      await qc.invalidateQueries({ queryKey: ["ask-nudges", org.orgId] });
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't update this suggestion."); }
    finally { setBusy(null); }
  }
  return <div className="space-y-2" aria-label="Ask suggestions">
    {data?.nudges.map((nudge) => <div key={nudge.id} className="min-w-0 space-y-2 rounded-lg border bg-card p-3 text-sm">
      <p className="break-words [overflow-wrap:anywhere]">{nudge.message}</p>
      {nudge.reminder_texted_at && <p className="text-xs text-muted-foreground">Reminder texted {new Date(nudge.reminder_texted_at).toLocaleDateString()}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy !== null} onClick={() => void choose(nudge.id, "do")}>Do it</Button>
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void choose(nudge.id, "snooze")}>Snooze 1 day</Button>
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void choose(nudge.id, "dismiss")}>Dismiss</Button>
      </div>
    </div>)}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}

export function AskNudgeCount() {
  const org = useOrg(); const load = useServerFn(askNudges);
  const { data } = useQuery({ queryKey: ["ask-nudges", org.orgId], queryFn: () => load({ data: { orgId: org.orgId } }), staleTime: 60000 });
  return data?.count ? <span aria-label={`${data.count} new suggestions`} className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs text-primary-foreground">{data.count}</span> : null;
}