import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { sendToHiringManager } from "@/lib/routing.functions";
import { HANDOFF_KIND, isHeld, routingFrom, type RoutingApp } from "@/lib/routing";

/**
 * Shown on an applicant who's still with the recruiter (Settings > Applicant routing:
 * "Recruiter screens first"). HR sees a "Send to hiring manager" button; managers see a note.
 * Renders nothing otherwise.
 */
export function ScreenFirstCard({ orgId, app, isHr, onRefresh }: {
  orgId: string;
  app: RoutingApp & { id: string };
  isHr: boolean;
  onRefresh: () => void;
}) {
  const qc = useQueryClient();
  const send = useServerFn(sendToHiringManager);
  const [busy, setBusy] = useState(false);
  const key = ["screen-first", orgId, app.id, app.status, app.job_id];
  const { data: held } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data: settings } = await supabase.from("messaging_settings").select("automations").eq("org_id", orgId).maybeSingle();
      const routing = routingFrom(settings?.automations);
      if (!isHeld(routing, app, [])) return false;
      const { data: events } = await supabase.from("application_events").select("kind")
        .eq("org_id", orgId).eq("application_id", app.id).eq("kind", HANDOFF_KIND).limit(1);
      return isHeld(routing, app, events ?? []);
    },
  });
  if (!held) return null;

  async function onSend() {
    setBusy(true);
    try {
      const r = await send({ data: { applicationId: app.id } });
      const who = r.manager ?? "the hiring manager";
      toast.success(r.already ? `Already sent to ${who}.` : `Sent to ${who}.`);
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ["events", app.id] });
      onRefresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="rounded-xl border border-sapphire/40 bg-background p-3">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><Send className="size-4 text-sapphire" />With the recruiter for screening</div>
      {isHr ? (
        <>
          <p className="mb-2 text-xs text-muted-foreground">
            The hiring manager hasn't been alerted yet. Send them over when they're ready. hireme also sends them on its own if they sit too long (Settings, Applicant routing).
          </p>
          <Button size="sm" disabled={busy} onClick={onSend}>{busy ? "Sending…" : "Send to hiring manager"}</Button>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">Recruiting screens this applicant first. You'll get a heads-up when they're sent to you.</p>
      )}
    </div>
  );
}
