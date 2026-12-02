import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { baselineSeen, markSeen, unseenKeys } from "@/lib/todo-seen";
import { supabase } from "@/integrations/supabase/client";
import { chunk, fetchAll } from "@/lib/fetch-all";
import { anyRecruiterFirst, HANDOFF_KIND, isHeld, routingFrom } from "@/lib/routing";
import { useOrg } from "@/lib/org";
import { isTestName, plural } from "@/lib/display";
import {
  managerTodo,
  SCORECARD_LOOKBACK_DAYS,
  TODO_GROUPS,
  todoTab,
  type TodoApp,
  type TodoCard,
  type TodoInterview,
  type TodoMsg,
  type TodoOffer,
} from "@/lib/manager-todo";

type App = TodoApp & { jobs: { title: string } | null; dealerships: { name: string } | null };

/** Every read runs as the signed-in user, so store access rules limit it to their stores. */
async function loadTodo(orgId: string, storeRole: boolean) {
  const apps = (
    await fetchAll<App>((f, t) =>
      supabase
        .from("applications")
        .select("id, full_name, status, created_at, needs_attention, dealership_id, job_id, jobs(title), dealerships!applications_dealership_id_fkey(name)")
        .eq("org_id", orgId)
        .in("status", ["new", "screening", "interview", "interview_complete", "offer", "other_location", "hiring_event"])
        .order("created_at")
        .range(f, t) as never,
    )
  ).filter((a) => !isTestName(a.full_name));
  const ids = (s: string) => apps.filter((a) => a.status === s).map((a) => a.id);
  const messages: TodoMsg[] = [];
  for (const part of chunk(ids("screening"))) {
    const { data } = await supabase
      .from("messages")
      .select("application_id, party, direction, purpose, created_at")
      .eq("party", "manager")
      .in("application_id", part);
    messages.push(...(data ?? []));
  }
  const since = new Date(Date.now() - (SCORECARD_LOOKBACK_DAYS + 1) * 864e5).toISOString();
  const { data: interviews } = await supabase
    .from("interviews")
    .select("id, application_id, starts_at, duration_min, status")
    .eq("org_id", orgId)
    .gte("starts_at", since)
    .lte("starts_at", new Date().toISOString());
  const cards: TodoCard[] = [];
  for (const part of chunk((interviews ?? []).map((i) => i.id))) {
    const { data } = await supabase.from("interview_scorecards").select("interview_id, submitted_at").in("interview_id", part);
    cards.push(...(data ?? []));
  }
  const offers: TodoOffer[] = [];
  for (const part of chunk([...ids("interview"), ...ids("offer")])) {
    const { data } = await supabase
      .from("offers")
      .select("application_id, status, is_offer_letter, created_at")
      .in("application_id", part);
    offers.push(...(data ?? []));
  }
  // Recruiter screens first: managers don't see "Decide" until the recruiter sends the applicant over.
  const held = new Set<string>();
  if (storeRole && ids("screening").length) {
    const { data: settings } = await supabase.from("messaging_settings").select("automations").eq("org_id", orgId).maybeSingle();
    const routing = routingFrom(settings?.automations);
    if (anyRecruiterFirst(routing)) {
      const maybe = apps.filter((a) => isHeld(routing, a, []));
      const done = new Set<string>();
      for (const part of chunk(maybe.map((a) => a.id))) {
        const { data } = await supabase.from("application_events").select("application_id").eq("kind", HANDOFF_KIND).in("application_id", part);
        for (const e of data ?? []) done.add(e.application_id);
      }
      for (const a of maybe) if (!done.has(a.id)) held.add(a.id);
    }
  }
  return { apps, messages, interviews: (interviews ?? []) as TodoInterview[], cards, offers, held };
}

export function ManagerTodo({ orgId }: { orgId: string }) {
  const org = useOrg();
  const storeRole = org.role === "dealer_manager" || org.role === "hiring_manager";
  const { data, isLoading } = useQuery({ queryKey: ["manager-todo", orgId, storeRole], queryFn: () => loadTodo(orgId, storeRole) });
  const [open, setOpen] = useState(false);
  const [storeKey, setStoreKey] = useState<string | null>(null);
  const [seen, setSeen] = useState<string[] | null>(null);
  const items = useMemo(() => (data ? managerTodo(data, Date.now()) : []), [data]);
  const keyOf = (i: (typeof items)[number]) => `${i.kind}-${i.interviewId ?? i.applicationId}`;
  const keys = useMemo(() => items.map(keyOf), [items]);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data: u }) => setStoreKey(`todo-seen:${u.user?.id ?? "anon"}:${orgId}`));
  }, [orgId]);
  useEffect(() => {
    if (!storeKey || !data || seen) return;
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(storeKey) ?? "null"); } catch { /* ignore */ }
    const next = baselineSeen(keys, stored);
    if (!stored) localStorage.setItem(storeKey, JSON.stringify({ keys: next }));
    setSeen(next);
  }, [storeKey, data, keys, seen]);

  if (isLoading || !data) return null;
  const app = new Map(data.apps.map((a) => [a.id, a]));
  const unseen = seen ? unseenKeys(keys, seen) : new Set<string>();
  const view = (k: string) => {
    if (!storeKey || !seen) return;
    const next = markSeen(seen, k, keys);
    localStorage.setItem(storeKey, JSON.stringify({ keys: next }));
    setSeen(next);
  };

  return (
    <div className="rounded-2xl bg-background shadow-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 p-5 text-left"
      >
        <span className="flex items-center gap-2">
          <h2 className="text-lg">Your to-do</h2>
          <span className="text-sm text-muted-foreground">({items.length})</span>
          {unseen.size > 0 && (
            <span className="rounded-full bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground" aria-label={`${unseen.size} new`}>
              {unseen.size} new
            </span>
          )}
        </span>
        {open ? <ChevronUp className="size-5 text-muted-foreground" /> : <ChevronDown className="size-5 text-muted-foreground" />}
      </button>
      {open && (
        <div className="px-5 pb-5">
          {items.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-sapphire" /> All caught up. Nothing is waiting on you right now.
            </p>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{plural(items.length, "thing")} waiting on you</p>
              {TODO_GROUPS.map((g) => {
                const list = items.filter((i) => g.kinds.includes(i.kind));
                if (!list.length) return null;
                return (
                  <div key={g.title}>
                    <h3 className="mb-1 text-sm font-semibold">
                      {g.title} <span className="font-normal text-muted-foreground">({list.length})</span>
                    </h3>
                    <ul className="divide-y">
                      {list.map((i) => {
                        const a = app.get(i.applicationId);
                        const k = keyOf(i);
                        return (
                          <li key={k}>
                            <Link
                              to="/applicants"
                              search={{ applicant: i.applicationId, tab: todoTab(i.kind), interview: i.interviewId }}
                              onClick={() => view(k)}
                              className="flex items-center justify-between gap-3 py-2 text-sm hover:text-sapphire"
                            >
                              <span className="flex min-w-0 items-start gap-2">
                                {unseen.has(k) && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-destructive" aria-label="New" />}
                                <span className="min-w-0">
                                  <span className="font-medium">{a?.full_name}</span>
                                  <span className="text-muted-foreground">
                                    {" "}· {a?.jobs?.title ?? ""} · {a?.dealerships?.name ?? ""}
                                  </span>
                                  <span className="block text-xs text-muted-foreground">{i.detail}</span>
                                </span>
                              </span>
                              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
