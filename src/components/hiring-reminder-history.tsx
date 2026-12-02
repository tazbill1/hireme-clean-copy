import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { applicantHiringReminders } from "@/lib/hiring-reminders.functions";

export function HiringReminderHistory({ orgId, appId }: { orgId: string; appId: string }) {
  const load = useServerFn(applicantHiringReminders); const qc = useQueryClient();
  const { data = [], error } = useQuery({ queryKey: ["hiring-reminders", orgId, appId], queryFn: async () => { const rows = await load({ data: { orgId, appId } }); void qc.invalidateQueries({ queryKey: ["reply-inbox", orgId] }); return rows; }, refetchInterval: 15000 });
  if (error) return <p className="text-xs text-destructive">Couldn't load hiring reminders.</p>;
  if (!data.length) return null;
  return <div className="space-y-2 border-t pt-3"><h3 className="text-sm font-semibold">Hiring reminders</h3>{data.map(item => <div key={item.id} className="min-w-0 space-y-1 text-sm [overflow-wrap:anywhere]">
    <p>{item.description}</p><p className="text-xs text-muted-foreground">{item.status === "simulated" ? "Reminder texted (demo)" : ["sent","delivered"].includes(item.status) ? "Reminder texted" : `Reminder ${item.status}`} {item.sent_at ? new Date(item.sent_at).toLocaleString() : "—"}</p>
    {item.reply && <p>{item.reply} · {item.reply_at && new Date(item.reply_at).toLocaleString()}</p>}
  </div>)}</div>;
}