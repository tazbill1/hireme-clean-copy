import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { myHiringReminders, setMyHiringReminders } from "@/lib/hiring-reminders.functions";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";

export function HiringReminderSetting({ orgId }: { orgId: string }) {
  const load = useServerFn(myHiringReminders); const save = useServerFn(setMyHiringReminders); const qc = useQueryClient(); const [busy, setBusy] = useState(false);
  const { data, error } = useQuery({ queryKey: ["my-hiring-reminders", orgId], queryFn: () => load({ data: { orgId } }) });
  return <div className="min-w-0 space-y-4"><h1 className="text-3xl">My profile</h1>{error ? <p role="alert">Couldn't load your profile.</p> : data ? <>
    <p className="break-words">{data.email}</p><p className="text-sm text-muted-foreground">{data.phone || "No mobile number on file"}</p>
    <div className="flex min-w-0 items-center justify-between gap-4 border-y py-4"><label htmlFor="hiring-reminders" className="text-sm font-medium">Text me hiring reminders</label><Switch id="hiring-reminders" checked={data.enabled} disabled={busy} onCheckedChange={async enabled => { setBusy(true); try { await save({ data: { orgId, enabled } }); await qc.invalidateQueries({ queryKey: ["my-hiring-reminders", orgId] }); toast.success("Reminder setting saved"); } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't save."); } finally { setBusy(false); } }} /></div>
  </> : <p className="text-muted-foreground">Loading…</p>}</div>;
}