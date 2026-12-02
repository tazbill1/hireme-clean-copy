import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { X, Phone } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { isValidUsPhone } from "@/lib/store-validation";
import { DIVISIONS } from "@/lib/jobs";
import { DIVISION_ROLES, toggleDivision } from "@/lib/approvals";
import { supabase } from "@/integrations/supabase/client";
import { useOrg, type Membership } from "@/lib/org";
import { TeamInvites } from "@/components/team-invites";
import { useServerFn } from "@tanstack/react-start";
import { teamCalendars } from "@/lib/member-calendars.functions";
import { CalendarLinkForm } from "@/components/calendar-link";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/team")({
  head: () => ({ meta: [{ title: "Team | WerkandMe Hiring" }, { name: "description", content: "Manage WerkandMe team roles, coverage and group texting settings." }, { property: "og:title", content: "Team | WerkandMe Hiring" }, { property: "og:description", content: "Manage team roles, coverage and group texting settings." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Team,
});

const roles: { v: Membership["role"]; l: string }[] = [
  { v: "group_admin", l: "Group admin" },
  { v: "recruiter", l: "HR / Recruiter" },
  { v: "regional_leader", l: "Regional leader" },
  { v: "dealer_manager", l: "Dealer manager (GM)" },
  { v: "hiring_manager", l: "Hiring manager" },
];
function MemberPhone({ id, phone, onSaved }: { id: string; phone: string | null; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(phone ?? "");
  const [busy, setBusy] = useState(false);
  async function save() {
    const v = value.trim();
    if (v && !isValidUsPhone(v)) return toast.error("Enter a 10-digit US phone number.");
    setBusy(true);
    const { error } = await supabase.from("org_members").update({ phone: v || null }).eq("id", id);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(v ? "Phone saved" : "Phone removed");
    setEditing(false);
    onSaved();
  }
  if (!editing)
    return (
      <div className="flex items-center gap-2 text-sm">
        <Phone className="size-4 text-muted-foreground" />
        {phone ? <a href={`tel:${phone}`} className="hover:underline">{phone}</a> : <span className="text-muted-foreground">No phone number</span>}
        <button className="text-xs text-sapphire hover:underline" onClick={() => { setValue(phone ?? ""); setEditing(true); }}>
          {phone ? "Edit" : "Add phone"}
        </button>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input type="tel" inputMode="tel" aria-label="Mobile phone" className="h-9 max-w-xs" placeholder="e.g. 555-0103"
        value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
      <Button size="sm" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
    </div>
  );
}

const scoped = new Set(["regional_leader", "dealer_manager", "hiring_manager"]);

function Team() {
  const org = useOrg();
  const qc = useQueryClient();
  const isAdmin = org.role === "group_admin" || org.isPlatformAdmin;
  const { data } = useQuery({
    queryKey: ["team", org.orgId],
    enabled: isAdmin,
    queryFn: async () => {
      const [m, s, r, d] = await Promise.all([
        supabase.from("org_members").select("*").eq("org_id", org.orgId).order("created_at"),
        supabase.from("org_member_scopes").select("*").eq("org_id", org.orgId),
        supabase.from("regions").select("id, name").eq("org_id", org.orgId).order("name"),
        supabase.from("dealerships").select("id, name").eq("org_id", org.orgId).order("name"),
      ]);
      return { members: m.data ?? [], scopes: s.data ?? [], regions: r.data ?? [], stores: d.data ?? [] };
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["team", org.orgId] });
  const getCalendars = useServerFn(teamCalendars);
  const { data: calendars } = useQuery({
    queryKey: ["team-calendars", org.orgId],
    enabled: isAdmin,
    queryFn: () => getCalendars({ data: { orgId: org.orgId } }),
  });

  if (!isAdmin) return <p>Only group admins can manage the team.</p>;

  async function setRole(id: string, role: Membership["role"]) {
    const { error } = await supabase.from("org_members").update({ role }).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Role updated");
    refresh();
  }
  async function addScope(memberId: string, value: string) {
    if (!value) return;
    const [kind, id = ""] = value.split(":");
    const { error } = await supabase.from("org_member_scopes").insert({
      org_id: org.orgId, member_id: memberId,
      region_id: kind === "r" ? id : null, dealership_id: kind === "s" ? id : null,
    });
    if (error) return toast.error(error.message);
    refresh();
  }
  async function removeMember(id: string, who: string) {
    const { error } = await supabase.from("org_members").delete().eq("id", id);
    if (error) return toast.error(error.message.includes("at least one group admin") ? "A group must keep at least one group admin." : error.message);
    toast.success(`${who} removed`);
    refresh();
  }
  async function setDivisions(id: string, divisions: string[] | null) {
    const { error } = await supabase.from("org_members").update({ divisions }).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Departments updated");
    refresh();
  }
  async function removeScope(id: string) {
    const { error } = await supabase.from("org_member_scopes").delete().eq("id", id);
    if (error) return toast.error(error.message);
    refresh();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">Team</h1>
        <p className="text-muted-foreground">Invite people, set their role, and choose the stores or regions they cover. Managers only see applicants for their stores, and you can limit a GM or hiring manager to some departments.</p>
      </div>
      <div className="overflow-hidden rounded-2xl bg-background shadow-sm">
        {data?.members.map((m) => {
          const mine = data.scopes.filter((s) => s.member_id === m.id);
          return (
            <div key={m.id} className="space-y-3 border-b p-4 last:border-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="font-semibold">{m.email ?? "Team member"}</div>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <button className="ml-auto text-xs text-muted-foreground hover:text-destructive sm:order-last">Remove</button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Remove {m.email ?? "this person"} from the team?</AlertDialogTitle>
                      <AlertDialogDescription>They'll lose access right away. You can invite them again later.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => removeMember(m.id, m.email ?? "this person")}>Remove</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                <select aria-label={`Role for ${m.email}`} className="h-9 rounded-md border bg-background px-2 text-sm"
                  value={m.role} onChange={(e) => setRole(m.id, e.target.value as Membership["role"])}>
                  {roles.map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
                </select>
              </div>
              {scoped.has(m.role) ? (
                <div className="flex flex-wrap items-center gap-2">
                  {mine.length === 0 && <span className="rounded-full bg-destructive/10 px-3 py-1 text-sm text-destructive" title="Managers should only see their own stores">Sees the whole group: add a store or region</span>}
                  {mine.map((s) => {
                    const label = s.region_id
                      ? `${data.regions.find((r) => r.id === s.region_id)?.name ?? "Region"} region`
                      : data.stores.find((d) => d.id === s.dealership_id)?.name ?? "Store";
                    return (
                      <span key={s.id} className="flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-sm">
                        {label}
                        <button aria-label={`Remove ${label}`} onClick={() => removeScope(s.id)} className="text-muted-foreground hover:text-destructive"><X className="size-3.5" /></button>
                      </span>
                    );
                  })}
                  <select aria-label={`Add coverage for ${m.email}`} className="h-8 rounded-md border bg-background px-2 text-xs"
                    value="" onChange={(e) => addScope(m.id, e.target.value)}>
                    <option value="">+ Add region or store</option>
                    {data.regions.length > 0 && <optgroup label="Regions">{data.regions.map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name}</option>)}</optgroup>}
                    <optgroup label="Stores">{data.stores.map((d) => <option key={d.id} value={`s:${d.id}`}>{d.name}</option>)}</optgroup>
                  </select>
                </div>
              ) : (
                <div className="text-sm text-muted-foreground">Sees every store in the group</div>
              )}
              {(DIVISION_ROLES as readonly string[]).includes(m.role) && (
                <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label={`Departments for ${m.email}`}>
                  <span className="text-muted-foreground">Departments:</span>
                  {DIVISIONS.map((d) => {
                    const on = !m.divisions?.length || m.divisions.includes(d.value);
                    return (
                      <button key={d.value} type="button" aria-pressed={on}
                        onClick={() => setDivisions(m.id, toggleDivision(m.divisions, d.value, DIVISIONS.map((x) => x.value)))}
                        className={on ? "rounded-full bg-sapphire px-3 py-1 text-xs text-primary-foreground" : "rounded-full border px-3 py-1 text-xs text-muted-foreground"}>
                        {d.label}
                      </button>
                    );
                  })}
                  <span className="text-xs text-muted-foreground">{m.divisions?.length ? "Only sees applicants for these departments" : "Sees every department"}</span>
                </div>
              )}
              <MemberPhone id={m.id} phone={m.phone} onSaved={refresh} />
              <CalendarLinkForm
                compact
                orgId={org.orgId}
                memberId={m.id}
                status={calendars?.[m.id] ?? { linked: false }}
                onChanged={() => qc.invalidateQueries({ queryKey: ["team-calendars", org.orgId] })}
              />
            </div>
          );
        })}
      </div>
      {data && <TeamInvites orgId={org.orgId} stores={data.stores} regions={data.regions} />}
    </div>
  );
}
