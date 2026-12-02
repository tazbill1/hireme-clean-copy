import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SOURCE_CHANNELS } from "@/lib/sources";
import { monthStart, REFERRAL_CHANNEL } from "@/lib/source-metrics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Admin-entered monthly spend per lead source, used for cost per hire. Referral cost comes from bonuses instead. */
export function SourceSpendSettings({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const key = ["source-spend", orgId];
  const { data } = useQuery({ queryKey: key, queryFn: async () => {
    const { data, error } = await supabase.from("source_spend").select("id, source, month, amount").eq("org_id", orgId).order("month", { ascending: false });
    if (error) throw error;
    return data;
  } });
  const sources = SOURCE_CHANNELS.filter((s) => s !== REFERRAL_CHANNEL);
  const [f, setF] = useState({ source: sources[0] as string, month: new Date().toISOString().slice(0, 7), amount: "" });
  const refresh = () => { void qc.invalidateQueries({ queryKey: key }); void qc.invalidateQueries({ queryKey: ["referrals", orgId] }); };
  async function save() {
    const month = monthStart(f.month), amount = Number(f.amount);
    if (!month || !f.amount || Number.isNaN(amount) || amount < 0) return toast.error("Pick a month and enter an amount.");
    const { error } = await supabase.from("source_spend").upsert({ org_id: orgId, source: f.source, month, amount, updated_at: new Date().toISOString() }, { onConflict: "org_id,source,month" });
    if (error) return toast.error("Couldn't save the spend.");
    toast.success("Spend saved"); setF({ ...f, amount: "" }); refresh();
  }
  async function remove(id: string) {
    const { error } = await supabase.from("source_spend").delete().eq("id", id).eq("org_id", orgId);
    if (error) return toast.error("Couldn't remove it."); refresh();
  }
  return (
    <div className="space-y-3 rounded-2xl border bg-background p-3">
      <p className="text-sm text-muted-foreground">Enter what each source cost per month (for example Indeed). Cost per hire on Referrals = spend ÷ hires. Referral cost comes from bonuses automatically.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_9rem_8rem_auto]">
        <select aria-label="Source" className="h-9 rounded-md border bg-background px-2 text-sm" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>{sources.map((s) => <option key={s}>{s}</option>)}</select>
        <Input aria-label="Month" type="month" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} />
        <Input aria-label="Amount in dollars" inputMode="decimal" placeholder="$ amount" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <Button onClick={save}>Save</Button>
      </div>
      <div className="divide-y text-sm">
        {data?.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-2 py-1.5">
            <span>{r.source} · {new Date(`${r.month}T12:00:00`).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</span>
            <span className="flex items-center gap-1 font-semibold">${Number(r.amount).toLocaleString()}<Button size="icon" variant="ghost" aria-label={`Remove ${r.source} spend`} onClick={() => remove(r.id)}><Trash2 /></Button></span>
          </div>
        ))}
      </div>
    </div>
  );
}
