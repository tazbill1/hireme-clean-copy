import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Loader2, Send } from "lucide-react";
import { z } from "zod";
import { useOrg } from "@/lib/org";
import { supabase } from "@/integrations/supabase/client";
import { canSeeNav } from "@/lib/nav";
import { isTestName } from "@/lib/display";
import { FLAG_LABEL, FLAG_TONE, filterConversations, suggestedKnowledgeLine, type FlagReason } from "@/lib/conversation-flags";
import { addAssistantKnowledge, listConversations, openFlags, reportBadAnswer, resolveFlags, tryPenny } from "@/lib/conversations.functions";
import { setAssistantPaused } from "@/lib/takeover.functions";
import { AssistantThreads } from "@/components/applicant-tools";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/conversations")({
  validateSearch: z.object({ app: z.string().uuid().optional() }),
  head: () => ({ meta: [{ title: "Conversations | hireme by WerkandMe" }, { name: "description", content: "Watch and steer Penny's text conversations with applicants." }, { property: "og:title", content: "Conversations | hireme by WerkandMe" }, { property: "og:description", content: "Review flagged applicant conversations, take over or hand back to Penny." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Conversations,
});

function Chip({ reason }: { reason: string }) {
  const r = reason as FlagReason;
  return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", FLAG_TONE[r] ?? "bg-muted")}>{FLAG_LABEL[r] ?? reason}</span>;
}

function useStores(orgId: string) {
  return useQuery({ queryKey: ["conversation-stores", orgId], queryFn: async () => { const { data, error } = await supabase.from("dealerships").select("id,name,assistant_name,timezone").eq("org_id", orgId).order("name"); if (error) throw error; return data ?? []; } });
}

function Conversations() {
  const org = useOrg();
  const { app } = Route.useSearch();
  if (!canSeeNav("/conversations", org)) return <p className="text-muted-foreground">Only HR, recruiters and admins can see Conversations.</p>;
  return app ? <Thread appId={app} /> : <List />;
}

function List() {
  const org = useOrg(); const load = useServerFn(listConversations);
  const { data: stores = [] } = useStores(org.orgId);
  const { data = [], isPending, error, refetch } = useQuery({ queryKey: ["conversations", org.orgId], queryFn: () => load({ data: { orgId: org.orgId } }), refetchInterval: 15000 });
  const [f, setF] = useState({ flagged: false, needsYou: false, paused: false, storeId: "", from: "", to: "", showTest: false });
  const rows = useMemo(() => {
    const zones = new Map(stores.map(s => [s.id, s.timezone]));
    return filterConversations(data, f, isTestName, id => zones.get(id ?? ""));
  }, [data, f, stores]);
  const toggle = (k: "flagged" | "needsYou" | "paused", label: string) => <button type="button" onClick={() => setF({ ...f, [k]: !f[k] })} className={cn("rounded-full border px-3 py-1 text-sm", f[k] ? "border-sapphire bg-sapphire text-primary-foreground" : "text-muted-foreground")}>{label}</button>;
  return <div className="space-y-5"><h1 className="text-3xl">Conversations</h1>
    <TryPenny stores={stores} />
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">{toggle("flagged", "Flagged")}{toggle("needsYou", "Needs you")}{toggle("paused", "Paused")}</div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <select aria-label="Store" className="h-9 rounded-md border bg-background px-2 text-sm" value={f.storeId} onChange={(e) => setF({ ...f, storeId: e.target.value })}><option value="">All stores</option>{stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <Input type="date" aria-label="From date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <Input type="date" aria-label="To date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </div>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.showTest} onCheckedChange={(c) => setF({ ...f, showTest: c === true })} />Show test applicants</label>
    </div>
    {error ? <div role="alert">Couldn't load conversations. <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button></div> : isPending ? <p className="text-muted-foreground">Loading…</p> : !rows.length ? <p className="text-muted-foreground">No conversations match.</p> : <ul className="divide-y border-y">
      {rows.map(r => <li key={r.application_id}><Link to="/conversations" search={{ app: r.application_id }} className="block min-w-0 space-y-1 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{r.full_name}</span><span className="text-xs text-muted-foreground">{new Date(r.last_at).toLocaleString()}</span></div>
        <p className="text-xs text-muted-foreground">{r.store_name}{r.ai_paused ? " · Paused" : ""}{r.needs_attention ? ` · Needs you: ${r.needs_attention}` : ""}</p>
        <p className="line-clamp-2 break-words text-sm [overflow-wrap:anywhere]">{r.last_body}</p>
        {r.open_flags.length > 0 && <div className="flex flex-wrap gap-1">{r.open_flags.map(x => <Chip key={x} reason={x} />)}</div>}
      </Link></li>)}
    </ul>}
  </div>;
}

function Thread({ appId }: { appId: string }) {
  const org = useOrg(); const qc = useQueryClient(); const navigate = useNavigate();
  const pause = useServerFn(setAssistantPaused); const resolve = useServerFn(resolveFlags); const loadFlags = useServerFn(openFlags);
  const report = useServerFn(reportBadAnswer); const addLine = useServerFn(addAssistantKnowledge);
  const { data: stores = [] } = useStores(org.orgId);
  const { data: app, refetch } = useQuery({ queryKey: ["conversation-app", appId], queryFn: async () => { const { data, error } = await supabase.from("applications").select("id,full_name,dealership_id,ai_paused_at,needs_attention").eq("org_id", org.orgId).eq("id", appId).maybeSingle(); if (error) throw error; return data; } });
  const { data: flags = [], refetch: refetchFlags } = useQuery({ queryKey: ["conversation-flags", appId], queryFn: () => loadFlags({ data: { orgId: org.orgId, applicationId: appId } }) });
  const [reportOpen, setReportOpen] = useState(false); const [note, setNote] = useState(""); const [line, setLine] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const assistantName = stores.find(s => s.id === app?.dealership_id)?.assistant_name ?? "Penny";
  const changed = () => { void refetch(); void refetchFlags(); void qc.invalidateQueries({ queryKey: ["conversations", org.orgId] }); };
  async function setPaused(p: boolean) { try { await pause({ data: { applicationId: appId, paused: p } }); toast.success(p ? `You've taken over. ${assistantName} won't reply.` : `${assistantName} is back on these texts.`); } catch (e) { toast.error((e as Error).message); } changed(); }
  async function markOk() { try { const r = await resolve({ data: { orgId: org.orgId, applicationId: appId } }); toast.success(r.resolved ? "Marked OK." : "No open flags."); } catch (e) { toast.error((e as Error).message); } changed(); }
  async function saveReport() { setBusy(true); try { await report({ data: { orgId: org.orgId, applicationId: appId, note } }); toast.success("Report saved."); setLine(suggestedKnowledgeLine(note)); } catch (e) { toast.error((e as Error).message); } setBusy(false); }
  async function confirmLine() { if (!line) return; setBusy(true); try { await addLine({ data: { orgId: org.orgId, line } }); toast.success(`Added to "Anything else it should know".`); closeReport(); } catch (e) { toast.error((e as Error).message); } setBusy(false); }
  function closeReport() { setReportOpen(false); setNote(""); setLine(null); }
  if (!app) return <div className="space-y-3"><Button variant="ghost" size="sm" onClick={() => void navigate({ to: "/conversations", search: { app: undefined } })}><ArrowLeft />Conversations</Button><p className="text-muted-foreground">Loading…</p></div>;
  const paused = !!app.ai_paused_at;
  return <div className="space-y-4">
    <Button variant="ghost" size="sm" className="-ml-2" onClick={() => void navigate({ to: "/conversations", search: { app: undefined } })}><ArrowLeft />Conversations</Button>
    <div className="space-y-1"><h1 className="text-2xl">{app.full_name}</h1><p className="text-sm text-muted-foreground">{stores.find(s => s.id === app.dealership_id)?.name}</p>
      {flags.length > 0 && <div className="flex flex-wrap gap-1">{[...new Set(flags.map(x => x.reason))].map(x => <Chip key={x} reason={x} />)}</div>}</div>
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      <Button size="sm" variant={paused ? "outline" : "default"} disabled={paused} onClick={() => void setPaused(true)}>Take over</Button>
      <Button size="sm" variant="outline" disabled={!paused} onClick={() => void setPaused(false)}>Hand back to {assistantName}</Button>
      <Button size="sm" variant="outline" disabled={!flags.length} onClick={() => void markOk()}>Mark OK</Button>
      <Button size="sm" variant="outline" onClick={() => setReportOpen(true)}>Report a bad answer</Button>
    </div>
    <AssistantThreads appId={appId} orgId={org.orgId} assistantName={assistantName} onChanged={changed} paused={paused} needsAttention={app.needs_attention} />
    <Dialog open={reportOpen} onOpenChange={(o) => { if (!o) closeReport(); }}>
      <DialogContent><DialogHeader><DialogTitle>Report a bad answer</DialogTitle></DialogHeader>
        {line === null ? <div className="space-y-3">
          <Textarea rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`What should ${assistantName} have said?`} />
          <Button className="w-full" disabled={busy || !note.trim()} onClick={() => void saveReport()}>Save report</Button>
        </div> : <div className="space-y-3">
          <p className="text-sm">Add this line to "Anything else it should know"?</p>
          <Textarea rows={3} maxLength={300} value={line} onChange={(e) => setLine(e.target.value)} />
          <div className="grid grid-cols-2 gap-2"><Button variant="outline" onClick={closeReport}>No thanks</Button><Button disabled={busy || !line.trim()} onClick={() => void confirmLine()}>Add line</Button></div>
        </div>}
      </DialogContent>
    </Dialog>
  </div>;
}

function TryPenny({ stores }: { stores: { id: string; name: string; assistant_name: string | null }[] }) {
  const org = useOrg(); const ask = useServerFn(tryPenny);
  const [storeId, setStoreId] = useState(""); const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const store = stores.find(s => s.id === (storeId || stores[0]?.id)); const name = store?.assistant_name ?? "Penny";
  async function send() {
    const body = text.trim(); if (!body || !store) return;
    const next = [...msgs, { role: "user" as const, content: body }]; setMsgs(next); setText(""); setBusy(true);
    try { const r = await ask({ data: { orgId: org.orgId, storeId: store.id, messages: next.slice(-30) } }); setMsgs([...next, { role: "assistant", content: r.reply }]); }
    catch (e) { toast.error((e as Error).message); setMsgs(msgs); setText(body); }
    setBusy(false);
  }
  return <details className="rounded-xl border bg-secondary/40">
    <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">Try {name}</summary>
    <div className="space-y-2 px-3 pb-3">
      <p className="text-[11px] text-muted-foreground">Practice only. Nothing is texted or saved to any applicant.</p>
      <select aria-label="Store" className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={store?.id ?? ""} onChange={(e) => { setStoreId(e.target.value); setMsgs([]); }}>{stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <div className="max-h-72 space-y-2 overflow-y-auto">
        {msgs.map((m, i) => <div key={i} className={cn("max-w-[85%]", m.role === "assistant" ? "" : "ml-auto")}><div className={cn("rounded-2xl px-3 py-2 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap", m.role === "assistant" ? "bg-sapphire text-primary-foreground" : "bg-background")}><div className="text-[10px] opacity-70">{m.role === "assistant" ? name : "You (as applicant)"}</div>{m.content}</div></div>)}
        {busy && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" />{name} is typing...</div>}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <Input value={text} maxLength={600} onChange={(e) => setText(e.target.value)} placeholder="Text as an applicant..." />
        <Button size="icon" disabled={busy || !text.trim() || !store} aria-label="Send"><Send /></Button>
      </form>
      {msgs.length > 0 && <Button size="sm" variant="ghost" onClick={() => setMsgs([])}>Start over</Button>}
    </div>
  </details>;
}
