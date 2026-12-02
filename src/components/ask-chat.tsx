import { Link, useLocation } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { Check, Download, FileText, Loader2, Mic, Send, Sparkles, Square, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { askSessionKey, isNewAskSession } from "@/components/ask-session";
import { useAskDictation } from "@/components/use-ask-dictation";
import { useAskSpeech } from "@/components/use-ask-speech";
import { useOrg } from "@/lib/org";
import { supabase } from "@/integrations/supabase/client";
import { applyAskActions, askHiringAssistant } from "@/lib/gm-assistant.functions";
import { reportNote, type Report } from "@/lib/gm-assistant";
import { parseMarkdown, type Inline } from "@/lib/ask-markdown";
import { describeAction, mentionedIds, needsRejectConfirm, type AskAction, type SavedAskAction } from "@/lib/ask-actions";
import { downloadReport, prepareReportPdf } from "@/lib/report-download";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AskPlanCard } from "@/components/ask-plan-card";
import type { SavedAskPlan } from "@/lib/ask-plans";
import { AskNudges, AskNudgeCount } from "@/components/ask-nudges";
import { storeDay } from "@/lib/store-dates";

export type AskMsg = {
  role: "user" | "assistant";
  content: string;
  reports?: Report[];
  plan?: SavedAskPlan | undefined;
  actions?: SavedAskAction[] | undefined;
  actionState?: "pending" | "done" | "cancelled" | "failed" | undefined;
  results?: string[] | undefined;
};

const EXAMPLES = [
  "Who did I interview last week?",
  "Find four good service candidates",
  "Tech pipeline at each store",
  "Which applicants need a decision?",
];

// One-tap reports; each wording maps to the existing pipeline report tool.
const QUICK_REPORTS = [
  { label: "Applicants by store", prompt: "Make a report of open applicants by store and stage, with a chart" },
  { label: "Applicants by role", prompt: "Make a report of open applicants by job role and stage" },
  { label: "By region", prompt: "Make a report of applicants by region and stage, with a chart" },
  { label: "Last 30 days", prompt: "Make a report of applicants who applied in the last 30 days, by store and stage" },
];

// Stage colors for the chart, lightest (new) to darkest (offer); closed stages muted.
const BAR = ["bg-primary/30", "bg-primary/50", "bg-primary/70", "bg-primary", "bg-status-connected-foreground", "bg-muted-foreground/40"];

/** "/applicants?store=x" → router props, so the query string becomes real search params. */
function linkProps(href: string) {
  const [to, query = ""] = href.split("?");
  return { to: (to || "/") as any, search: Object.fromEntries(new URLSearchParams(query)) as any };
}

function Inlines({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((n, i) =>
        n.t === "text" ? <span key={i}>{n.text}</span>
        : n.t === "bold" ? <strong key={i} className="font-semibold"><Inlines nodes={n.children} /></strong>
        : n.t === "italic" ? <em key={i}><Inlines nodes={n.children} /></em>
        : n.t === "code" ? <code key={i} className="rounded bg-muted px-1 text-[0.9em]">{n.text}</code>
        : n.href.startsWith("/") ? (
          <Link key={i} {...linkProps(n.href)} className="font-medium text-primary underline underline-offset-2">
            <Inlines nodes={n.children} />
          </Link>
        ) : (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline underline-offset-2">
            <Inlines nodes={n.children} />
          </a>
        ),
      )}
    </>
  );
}

function Reply({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className="space-y-2 break-words">
      {blocks.map((b, i) =>
        b.t === "p" ? (
          <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}<Inlines nodes={l} /></span>)}</p>
        ) : b.t === "h" ? (
          <p key={i} className="font-semibold"><Inlines nodes={b.children} /></p>
        ) : b.t === "ul" ? (
          <ul key={i} className="list-disc space-y-1 pl-5">{b.items.map((it, j) => <li key={j}><Inlines nodes={it} /></li>)}</ul>
        ) : (
          <ol key={i} start={b.start} className="list-decimal space-y-1 pl-5">{b.items.map((it, j) => <li key={j}><Inlines nodes={it} /></li>)}</ol>
        ),
      )}
    </div>
  );
}

function ReportCard({ report }: { report: Report }) {
  const org = useOrg();
  const paper = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const max = Math.max(1, ...report.rows.map((r) => r.total));
  async function pdf() {
    if (!paper.current) return;
    setBusy(true);
    try {
      const blob = await prepareReportPdf(paper.current);
      downloadReport(blob, `${report.title.replace(/[^\w -]/g, "").trim() || "report"}-${storeDay(Date.now())}.pdf`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 space-y-2">
      <div ref={paper} className="rounded-lg border bg-background p-3 text-foreground">
        <header data-pdf-block className="mb-2">
          <p className="text-xs text-muted-foreground">{org.orgName}</p>
          <h3 className="text-base font-semibold">{report.title}</h3>
          <p className="text-xs text-muted-foreground">{report.subtitle} · {format(new Date(`${storeDay(Date.now())}T12:00:00`), "MMM d, yyyy")}</p>
        </header>
        {report.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No applicants match.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead data-pdf-block>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-1 pr-2 font-medium">{report.groupLabel}</th>
                  {report.columns.map((c) => <th key={c} className="px-1 py-1 text-right font-medium">{c}</th>)}
                  <th className="py-1 pl-1 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.label} data-pdf-block className="border-b last:border-0">
                    <td className="py-1 pr-2">
                      {r.href ? <Link {...linkProps(r.href)} className="text-primary underline-offset-2 hover:underline">{r.label}</Link> : r.label}
                    </td>
                    {r.cells.map((n, i) => <td key={i} className="px-1 py-1 text-right">{n}</td>)}
                    <td className="py-1 pl-1 text-right font-semibold">{r.total}</td>
                  </tr>
                ))}
                <tr data-pdf-block className="border-t font-semibold">
                  <td className="py-1 pr-2">Total</td>
                  {report.totals.map((n, i) => <td key={i} className="px-1 py-1 text-right">{n}</td>)}
                  <td className="py-1 pl-1 text-right">{report.total}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {report.chart && report.rows.length > 0 && (
          <div data-pdf-block className="mt-3 space-y-1.5">
            {report.rows.map((r) => (
              <div key={r.label} className="flex items-center gap-2 text-xs">
                <span className="w-24 shrink-0 truncate" title={r.label}>{r.label}</span>
                <div className="flex h-3 flex-1 overflow-hidden rounded-sm bg-muted" style={{ maxWidth: `${(r.total / max) * 100}%` }}>
                  {r.cells.map((n, i) => n > 0 && <div key={i} className={BAR[i]} style={{ width: `${(n / r.total) * 100}%` }} title={`${report.columns[i]}: ${n}`} />)}
                </div>
                <span className="w-6 shrink-0 text-right tabular-nums">{r.total}</span>
              </div>
            ))}
            <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[11px] text-muted-foreground">
              {report.columns.map((c, i) => <span key={c} className="flex items-center gap-1"><span className={cn("inline-block size-2 rounded-sm", BAR[i])} />{c}</span>)}
            </div>
          </div>
        )}
        <footer data-pdf-block className="mt-2 text-[11px] text-muted-foreground">Prepared by Ask · hireme by WerkandMe</footer>
      </div>
      <Button variant="outline" size="sm" onClick={pdf} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />}Download PDF
      </Button>
    </div>
  );
}

/** Any Ask answer as a printable, downloadable report (built in the browser; no new AI call). */
function AnswerReport({ question, answer }: { question: string; answer: string }) {
  const org = useOrg();
  const paper = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = (question.trim() || "Ask answer").replace(/\s+/g, " ").slice(0, 120);
  async function pdf() {
    if (!paper.current) return;
    setBusy(true);
    try {
      const blob = await prepareReportPdf(paper.current);
      downloadReport(blob, `${title.replace(/[^\w -]/g, "").trim().slice(0, 60) || "report"}-${storeDay(Date.now())}.pdf`);
    } finally {
      setBusy(false);
    }
  }
  if (!open) {
    return (
      <Button variant="ghost" size="sm" className="mt-2 h-7 px-2 text-xs" onClick={() => setOpen(true)}>
        <FileText />Turn into report
      </Button>
    );
  }
  return (
    <div className="mt-3 space-y-2">
      <div ref={paper} className="rounded-lg border bg-background p-3 text-foreground">
        <header data-pdf-block className="mb-2">
          <p className="text-xs text-muted-foreground">{org.orgName}</p>
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="text-xs text-muted-foreground">{format(new Date(`${storeDay(Date.now())}T12:00:00`), "MMM d, yyyy")}</p>
        </header>
        <div data-pdf-block className="text-sm"><Reply text={answer} /></div>
        <footer data-pdf-block className="mt-2 text-[11px] text-muted-foreground">Prepared by Ask · hireme by WerkandMe</footer>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={pdf} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Download />}Download PDF
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Close</Button>
      </div>
    </div>
  );
}

/** Confirm card for changes Ask proposed. Nothing is saved until Confirm. */
function ConfirmCard({ msg, onDone }: { msg: AskMsg; onDone: (state: AskMsg["actionState"], results?: string[]) => void }) {
  const org = useOrg();
  const apply = useServerFn(applyAskActions);
  const qc = useQueryClient();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const actions = msg.actions ?? [];
  const reject = needsRejectConfirm(actions);
  if (msg.actionState === "done" || msg.actionState === "cancelled" || msg.actionState === "failed") {
    return (
      <div className="mt-2 rounded-lg border bg-muted/40 p-3 text-xs">
        {msg.actionState === "cancelled" ? "Cancelled — nothing was changed." : (
          <ul className="space-y-1">{msg.results?.map((r, i) => <li key={i} className={cn("flex gap-1.5", msg.actionState === "failed" && "text-destructive")}>{msg.actionState === "failed" ? <X className="size-3.5 shrink-0" /> : <Check className="size-3.5 shrink-0" />}{r}</li>)}</ul>
        )}
      </div>
    );
  }
  async function confirm(cancel = false) {
    setBusy(true); setErr(null);
    try {
      const r = await apply({ data: { orgId: org.orgId, actionIds: actions.map((a) => a.actionId), confirmRejection: sure, cancel } });
      await qc.invalidateQueries();
      onDone(cancel && r.results.every((x) => x.status === "cancelled") ? "cancelled" : r.results.every((x) => x.ok) ? "done" : "failed", r.results.map((x) => (x.ok ? `Saved: ${x.message}` : x.message)));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
      <p className="text-xs font-semibold">Review before saving</p>
      <ul className="list-disc space-y-1 pl-4 text-sm">{actions.map((a, i) => <li key={i}>{a.description ?? describeAction(a)}</li>)}</ul>
      {reject && (
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          I'm sure — this is a "No" decision for this applicant.
        </label>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void confirm()} disabled={busy || (reject && !sure)}>{busy && <Loader2 className="animate-spin" />}Confirm</Button>
        <Button size="sm" variant="outline" onClick={() => void confirm(true)} disabled={busy}>Cancel</Button>
      </div>
    </div>
  );
}

type Pick = { id: string; name: string };

/** The Ask conversation. Used on the Ask page and in the chat panel. */
export function AskChat({ compact = false, onNavigate }: { compact?: boolean; onNavigate?: () => void }) {
  const { msgs, setMsgs } = useAskConversation();
  const voice = useContext(AskContext)?.voice;
  const org = useOrg();
  const ask = useServerFn(askHiringAssistant);
  const [text, setText] = useState("");
  const dictation = useAskDictation(text, setText, (words) => void send(words, true), () => voice?.stop());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Pick[]>([]);
  const [options, setOptions] = useState<(Pick & { store: string | null })[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs.length, busy]);

  // "@Sa" at the end of the text → applicants you can see whose name matches.
  const mentionQuery = /(?:^|\s)@([\p{L}'-]{0,30})$/u.exec(text)?.[1] ?? null;
  useEffect(() => {
    if (mentionQuery === null) { setOptions([]); return; }
    let live = true;
    const t = setTimeout(async () => {
      let q = supabase.from("applications").select("id, full_name, dealerships!applications_dealership_id_fkey(name)").eq("org_id", org.orgId).is("archived_at", null);
      if (mentionQuery) q = q.ilike("full_name", `%${mentionQuery.replace(/[%_,()]/g, "")}%`);
      const { data } = await q.order("created_at", { ascending: false }).limit(6);
      if (live) setOptions(((data ?? []) as any[]).map((r) => ({ id: r.id, name: r.full_name, store: r.dealerships?.name ?? null })));
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [mentionQuery, org.orgId]);

  function choose(o: Pick) {
    setText((t) => t.replace(/@([\p{L}'-]{0,30})$/u, `@${o.name} `));
    setPicked((p) => [...p.filter((x) => x.id !== o.id), { id: o.id, name: o.name }]);
    setOptions([]);
    box.current?.focus();
  }

  function updateMsg(i: number, patch: Partial<AskMsg>) {
    setMsgs(msgs.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  }

  async function send(q: string, fromVoice = false) {
    const body = q.trim();
    if (!body || busy || (!fromVoice && (dictation.listening || dictation.transcribing))) return;
    voice?.stop();
    const next: AskMsg[] = [...msgs, { role: "user", content: body }];
    setMsgs(next);
    setText("");
    setError(null);
    setBusy(true);
    const mentions = mentionedIds(body, picked);
    setPicked([]);
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Detroit";
      // Reports travel as a short note so follow-ups ("only last 30 days") can adjust them.
      const history = next.slice(-20).map((m) => ({
        role: m.role,
        content: [m.content, ...(m.reports ?? []).map(reportNote), m.actionState && `(proposed changes: ${m.actionState})`, m.plan && `[Saved plan ${m.plan.id}: ${m.plan.steps.map((s) => s.description).join("; ")}. Use its existing card; do not create another plan unless explicitly requested.]`].filter(Boolean).join("\n").slice(0, 6000) || "(report)",
      }));
      const r = await ask({ data: { orgId: org.orgId, timeZone, messages: history, mentions } });
      const acts = r.actions;
      setMsgs([...next, { role: "assistant", content: r.reply, reports: r.reports, actions: acts.length ? acts : undefined, plan: r.plan, actionState: acts.length ? "pending" : undefined }]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto"
        onClick={(e) => { if (onNavigate && (e.target as HTMLElement).closest("a")) onNavigate(); }}
      >
        <AskNudges onPropose={(message) => setMsgs([...msgs, message])} />
        {msgs.length === 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((e) => (
                <Button key={e} variant="outline" size="sm" onClick={() => send(e)} disabled={busy}>{e}</Button>
              ))}
            </div>
            <p className="pt-1 text-xs font-medium text-muted-foreground">Quick reports</p>
            <div className="flex flex-wrap gap-2">
              {QUICK_REPORTS.map((r) => (
                <Button key={r.label} variant="secondary" size="sm" onClick={() => send(r.prompt)} disabled={busy}><FileText />{r.label}</Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Tip: type <b>#update @</b> and pick an applicant to add a note, move their stage or leave feedback. You'll confirm before anything saves.</p>
          </div>
        )}
        {msgs.map((m, i) => (
          <div
            key={i}
            className={m.role === "user"
              ? "ml-auto w-fit max-w-[85%] break-words [overflow-wrap:anywhere] rounded-2xl bg-primary px-4 py-2 text-primary-foreground"
              : cn("min-w-0 break-words [overflow-wrap:anywhere] rounded-2xl border bg-card px-4 py-3 text-sm", compact ? "max-w-full" : "max-w-[95%]")}
          >
            {m.role === "user" ? m.content : (
              <>
                {m.content && <Reply text={m.content} />}
                {m.reports?.map((r, j) => <ReportCard key={j} report={r} />)}
                {m.actions && <ConfirmCard msg={m} onDone={(state, results) => updateMsg(i, { actionState: state, results })} />}
                {m.plan && <AskPlanCard plan={m.plan} />}
                {m.content && !m.reports?.length && !m.actions && !m.plan && (
                  <AnswerReport question={msgs[i - 1]?.role === "user" ? msgs[i - 1]!.content : ""} answer={m.content} />
                )}
              </>
            )}
          </div>
        ))}
        {busy && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Working on it...</div>}
        {error && <div className="text-sm text-destructive">{error}</div>}
        <div ref={end} />
      </div>
      <form className="relative flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        {options.length > 0 && (
          <ul role="listbox" aria-label="Pick an applicant" className="absolute bottom-full left-0 right-12 z-10 mb-1 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md">
            {options.map((o) => (
              <li key={o.id}>
                <button type="button" role="option" aria-selected={false} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent" onClick={() => choose(o)}>
                  <span className="truncate font-medium">{o.name}</span>
                  {o.store && <span className="shrink-0 text-xs text-muted-foreground">{o.store}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        <Textarea
          ref={box}
          aria-label="Your question"
          rows={2}
          value={text}
          readOnly={dictation.listening}
          placeholder="Ask anything, or #update @name ..."
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (options.length && options[0]) choose(options[0]); else void send(text);
            }
          }}
        />
        {dictation.supported && <Button type="button" variant={dictation.listening ? "destructive" : "outline"} size="icon" className="h-10 shrink-0" aria-label={dictation.listening ? "Stop speaking" : "Speak"} aria-pressed={dictation.listening} title={dictation.listening ? "Stop speaking" : "Speak your question"} onClick={dictation.toggle} disabled={busy || dictation.transcribing}>
          {dictation.listening ? <Square /> : <Mic />}
        </Button>}
        <Button type="submit" className="shrink-0" disabled={busy || dictation.listening || dictation.transcribing || !text.trim()} aria-label="Send"><Send /></Button>
      </form>
      {dictation.listening && <p role="status" className="text-xs text-muted-foreground">Listening...</p>}
      {dictation.error && <p role="alert" className="text-xs text-destructive">{dictation.error}</p>}
      {voice?.error && <p role="alert" className="text-xs text-muted-foreground">{voice.error}</p>}
    </div>
  );
}

/** Clears only this signed-in user's in-memory Ask conversation. */
export function AskClearChat() {
  const ctx = useContext(AskContext);
  return (
    <Button variant="ghost" size="icon" aria-label="Clear chat" title="Clear chat" disabled={!ctx?.msgs.length} onClick={() => {
      if (window.confirm("Clear this chat?")) ctx?.clear();
    }}><Trash2 className="size-4" /></Button>
  );
}

export function AskSpeakerToggle() {
  const voice = useContext(AskContext)?.voice;
  if (!voice?.supported) return null;
  return <Button variant="ghost" size="icon" aria-label="Read Penny's replies aloud" title={voice.enabled ? "Turn spoken replies off" : "Turn spoken replies on"} aria-pressed={voice.enabled} onClick={voice.toggle}>
    {voice.enabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
  </Button>;
}

// ---------------------------------------------------------------------------
// One conversation per signed-in session, shared by the Ask page and the chat panel.
// ---------------------------------------------------------------------------

const AskContext = createContext<{ msgs: AskMsg[]; setMsgs: (m: AskMsg[]) => void; clear: () => void; open: boolean; setOpen: (o: boolean) => void; voice: ReturnType<typeof useAskSpeech> } | null>(null);

export function AskProvider({ children }: { children: React.ReactNode }) {
  const [msgs, setMsgs] = useState<AskMsg[]>([]);
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const voice = useAskSpeech(msgs, userId);
  const sessionKey = useRef<string | null>(null);
  const revision = useRef(0);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = askSessionKey(session);
      setUserId(session?.user.id ?? null);
      if (!isNewAskSession(sessionKey.current, next)) return;
      sessionKey.current = next;
      revision.current += 1;
      setVersion(revision.current);
      setMsgs([]);
      setOpen(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  // Ignore late replies from the previous login and remount to discard drafts/audio.
  const saveMsgs = (messages: AskMsg[]) => { if (revision.current === version) setMsgs(messages); };
  const clear = () => {
    voice.stop();
    revision.current += 1;
    setVersion(revision.current);
    setMsgs([]);
  };
  return <AskContext.Provider key={version} value={{ msgs, setMsgs: saveMsgs, clear, open, setOpen: (value) => { if (!value) voice.stop(); setOpen(value); }, voice }}>{children}</AskContext.Provider>;
}

/** Header button, next to the bell on both phone and computer, so Ask never covers page content. */
export function AskHeaderButton() {
  const loc = useLocation();
  const ctx = useContext(AskContext);
  if (!ctx || loc.pathname.startsWith("/ask")) return null;
  return (
    <Button variant="outline" size="sm" className="h-9 gap-1.5 rounded-full px-3 font-semibold" aria-label="Open Ask" onClick={() => ctx.setOpen(true)}>
      <Sparkles className="h-4 w-4" />
      Ask
      <AskNudgeCount />
    </Button>
  );
}

function useAskConversation() {
  const ctx = useContext(AskContext);
  const [local, setLocal] = useState<AskMsg[]>([]);
  return ctx ?? { msgs: local, setMsgs: setLocal };
}

/** Ask panel: full screen on a phone, a side panel on a computer (the page stays
 * usable next to it). Opened from the header button; hidden on the Ask page itself. */
export function AskBubble() {
  const loc = useLocation();
  const ctx = useContext(AskContext);
  const [localOpen, setLocalOpen] = useState(false);
  const open = ctx ? ctx.open : localOpen;
  const setOpen = ctx ? ctx.setOpen : setLocalOpen;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (loc.pathname.startsWith("/ask")) return null;
  // On a phone the panel covers the page, so following a link closes it.
  const closeOnPhone = () => { if (window.matchMedia("(max-width: 639px)").matches) setOpen(false); };
  return open ? (
    <section
      aria-label="Ask"
      className="fixed inset-0 z-50 flex flex-col gap-3 bg-background p-4 sm:inset-y-0 sm:left-auto sm:right-0 sm:w-[28rem] sm:border-l sm:shadow-2xl"
    >
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Sparkles className="size-4" /> Ask</h2>
        <div className="flex shrink-0 items-center gap-1">
          <AskSpeakerToggle />
          <AskClearChat />
          <Button variant="ghost" size="icon" aria-label="Close Ask" onClick={() => setOpen(false)}><X /></Button>
        </div>
      </div>
      <AskChat compact onNavigate={closeOnPhone} />
    </section>
  ) : null;
}
