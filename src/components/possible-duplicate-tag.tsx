import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/lib/org";
import { canPostJobs, STATUS_LABEL, type AppStatus } from "@/lib/jobs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const REASON: Record<string, string> = { same_email: "Same email", same_phone: "Same phone", same_name_phone: "Same name + phone" };
const KIND: Record<string, string> = { application: "Applicant", referrer: "Referring employee", team_member: "Team member" };
type Rec = { type: string; id: string; name: string; email: string | null; phone: string | null; store: string; status: string; created: string | null; visible: boolean };

const orFilter = (appId: string) => `and(record_a_type.eq.application,record_a_id.eq.${appId}),and(record_b_type.eq.application,record_b_id.eq.${appId})`;

/** Small tag in the applicant panel when an open possible-duplicate match involves this applicant. */
export function useOpenDuplicate(appId: string) {
  return useQuery({
    queryKey: ["possible-dup", appId],
    queryFn: async () => (await supabase.from("possible_duplicates").select("id").eq("status", "open").or(orFilter(appId)).limit(1)).data?.[0] ?? null,
  });
}

/** Loads every open match for this applicant with both records, using the viewer's own access. */
function useMatches(appId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["possible-dup-detail", appId],
    enabled,
    queryFn: async () => {
      const rows = (await supabase.from("possible_duplicates").select("*").eq("status", "open").or(orFilter(appId))).data ?? [];
      const ids = (t: string) => [...new Set(rows.flatMap((d) => [d.record_a_type === t ? d.record_a_id : null, d.record_b_type === t ? d.record_b_id : null]).filter(Boolean) as string[])];
      const [apps, refs, mems, stores] = await Promise.all([
        ids("application").length ? supabase.from("applications").select("id, full_name, email, phone, dealership_id, status, created_at").in("id", ids("application")) : Promise.resolve({ data: [] }),
        ids("referrer").length ? supabase.from("referrers").select("id, employee_name, email, phone, store_id, active, created_at").in("id", ids("referrer")) : Promise.resolve({ data: [] }),
        ids("team_member").length ? supabase.from("org_members").select("id, email, role, created_at").in("id", ids("team_member")) : Promise.resolve({ data: [] }),
        supabase.from("dealerships").select("id, name"),
      ]);
      const store = (id: string | null) => (stores.data ?? []).find((s) => s.id === id)?.name ?? "";
      const rec = (type: string, id: string): Rec => {
        if (type === "application") {
          const a = (apps.data ?? []).find((x) => x.id === id);
          if (a) return { type, id, name: a.full_name, email: a.email, phone: a.phone, store: store(a.dealership_id), status: STATUS_LABEL[a.status as AppStatus] ?? a.status, created: a.created_at, visible: true };
        } else if (type === "referrer") {
          const r = (refs.data ?? []).find((x) => x.id === id);
          if (r) return { type, id, name: r.employee_name, email: r.email, phone: r.phone, store: store(r.store_id), status: r.active ? "Active" : "Inactive", created: r.created_at, visible: true };
        } else {
          const m = (mems.data ?? []).find((x) => x.id === id);
          if (m) return { type, id, name: m.email ?? "Team member", email: m.email, phone: null, store: "", status: m.role === "recruiter" ? "HR / Recruiter" : m.role.replace(/_/g, " "), created: m.created_at, visible: true };
        }
        return { type, id, name: "Not visible to you", email: null, phone: null, store: "", status: "", created: null, visible: false };
      };
      // Current applicant always on top, the possible match stacked below.
      return rows.map((d) => {
        const a = rec(d.record_a_type, d.record_a_id), b = rec(d.record_b_type, d.record_b_id);
        const meFirst = d.record_a_type === "application" && d.record_a_id === appId;
        return { id: d.id, reason: d.match_reason, me: meFirst ? a : b, other: meFirst ? b : a };
      });
    },
  });
}

export function PossibleDuplicateTag({ appId }: { appId: string }) {
  const { data } = useOpenDuplicate(appId);
  const [open, setOpen] = useState(false);
  if (!data) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-full bg-warning/20 px-2 py-0.5 text-xs font-medium text-warning-foreground hover:underline">
        <Copy className="size-3" />Possible duplicate
      </button>
      {open && <DuplicateReview appId={appId} onClose={() => setOpen(false)} />}
    </>
  );
}

function DuplicateReview({ appId, onClose }: { appId: string; onClose: () => void }) {
  const org = useOrg();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const canEdit = canPostJobs(org.role, org.isPlatformAdmin);
  const { data, isPending } = useMatches(appId, true);
  const [merging, setMerging] = useState<string | null>(null);
  const [keep, setKeep] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["possible-dup"] }),
    qc.invalidateQueries({ queryKey: ["possible-dup-detail"] }),
    qc.invalidateQueries({ queryKey: ["duplicates"] }),
    qc.invalidateQueries({ queryKey: ["applicants"] }),
    qc.invalidateQueries({ queryKey: ["open-dup-apps"] }),
  ]);

  async function notDup(id: string) {
    setBusy(true);
    const { error } = await supabase.rpc("mark_not_duplicate", { _dup: id });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Marked as not a duplicate");
    await refresh();
    onClose();
  }
  async function doMerge(dupId: string) {
    if (!keep) return;
    setBusy(true);
    const { error } = await supabase.rpc("merge_duplicate", { _dup: dupId, _keep: keep });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Records merged");
    await refresh();
    onClose();
    // If the other record was kept, show that profile so you land on the surviving applicant.
    if (keep !== appId) void navigate({ to: "/applicants", search: (s: Record<string, unknown>) => ({ ...s, applicant: keep }) as never });
  }

  const card = (r: Rec, label: string) => (
    <div className="space-y-0.5 rounded-xl border p-3 text-sm">
      <div className="text-xs font-medium text-muted-foreground">{label} · {KIND[r.type]}</div>
      <div className="font-semibold">{r.name}</div>
      {r.email && <div className="truncate">{r.email}</div>}
      {r.phone && <div>{r.phone}</div>}
      <div className="text-xs text-muted-foreground">{[r.store, r.status, r.created ? `Added ${new Date(r.created).toLocaleDateString()}` : ""].filter(Boolean).join(" · ")}</div>
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Possible duplicate</DialogTitle>
          <DialogDescription>{canEdit ? "Compare the two records, then merge them or mark them as not a duplicate." : "Only Recruiting/HR and group admins can merge."}</DialogDescription>
        </DialogHeader>
        {isPending && <p className="text-sm text-muted-foreground">Loading…</p>}
        {!isPending && !data?.length && <p className="text-sm text-muted-foreground">No open matches left for this applicant.</p>}
        <div className="space-y-4">
          {(data ?? []).map((d) => {
            const bothApps = d.me.type === "application" && d.other.type === "application" && d.me.visible && d.other.visible;
            const isMerging = merging === d.id;
            return (
              <div key={d.id} className="space-y-3">
                <span className="inline-block rounded-full bg-warning/20 px-2 py-0.5 text-xs font-medium text-warning-foreground">{REASON[d.reason] ?? d.reason}</span>
                {!isMerging ? (
                  <>
                    {card(d.me, "This applicant")}
                    {card(d.other, "Possible match")}
                    {canEdit && (
                      <div className="grid grid-cols-2 gap-3">
                        <Button variant="outline" className="h-11" disabled={busy} onClick={() => notDup(d.id)}>Not a duplicate</Button>
                        <Button className="h-11" disabled={busy || !bothApps} onClick={() => { setKeep(d.me.id); setMerging(d.id); }}>Merge</Button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-3 text-sm">
                    <p>Pick the record to keep. Everything from the other one (timeline, messages, interviews, offers, consents, referrals, onboarding) moves onto it, and the other is archived, not deleted. Do Not Hire is kept if either had it.</p>
                    {[d.me, d.other].map((r) => (
                      <label key={r.id} className={cn("flex cursor-pointer items-start gap-2 rounded-xl border p-3", keep === r.id && "border-sapphire bg-accent")}>
                        <input type="radio" name={`keep-${d.id}`} checked={keep === r.id} onChange={() => setKeep(r.id)} className="mt-1" />
                        <span><b>Keep {r.name}</b><br /><span className="text-muted-foreground">{[r.email, r.phone, r.store, r.status].filter(Boolean).join(" · ")}</span></span>
                      </label>
                    ))}
                    <div className="grid grid-cols-2 gap-3">
                      <Button variant="outline" className="h-11" onClick={() => setMerging(null)}>Back</Button>
                      <Button className="h-11" onClick={() => doMerge(d.id)} disabled={busy || !keep}>Merge</Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
