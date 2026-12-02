import { followUpIndex, matchesFollowUp, type ContactMessage } from "@/lib/applicant-follow-up";
import { duplicateIds, isUnseen, needsAttention, type SeenState } from "@/lib/applicant-funnel";
import { searchApplicants } from "@/lib/applicant-search.functions";
import { LoaderCircle } from "lucide-react";
import { BulkMessageCompose, useBulkSettings } from "@/components/bulk-message-compose";
import { canSendBulk, selectAllShown } from "@/lib/bulk-messaging";
import { PossibleDuplicateTag, useOpenDuplicate } from "@/components/possible-duplicate-tag";
import { TagOverflow } from "@/components/tag-overflow";
import { orderCardFlags, type CardFlag } from "@/lib/card-tags";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { OnboardingPanel } from "@/components/onboarding-panel";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Mail, Phone, FileText, Star, ArrowRightLeft, X, UserCheck, Search, LayoutGrid, List, Linkedin, Pencil, MessageSquare } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import type { Database } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/lib/org";
import { BOARD_SHORT_LABEL, STATUSES, STATUS_LABEL, STATUS_COLOR, canPostJobs, canSetDoNotHire, isRejection, type AppStatus } from "@/lib/jobs";
import { StatusPill, statusSelectStyle } from "@/components/status-pill";
import { doNotHireRepeats } from "@/lib/do-not-hire";

const confirmRejection = (s: AppStatus, n: number) =>
  !isRejection(s) || window.confirm(`Move ${n === 1 ? "this applicant" : `${n} applicants`} to "${STATUS_LABEL[s]}"?${s === "rejected" || s === "unqualified" ? " They will also go to their region's talent pool." : ""}`);
import { statusEventRows } from "@/lib/status-log";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ApplicantNotes } from "@/components/applicant-notes";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { AddCandidateDialog } from "@/components/add-candidate-dialog";
import { canAddCandidate } from "@/lib/manual-candidate";
import { SOURCE_CHANNELS } from "@/lib/sources";
import { AssistantThreads, InterviewsPanel, TextCompose } from "@/components/applicant-tools";
import { smsSender } from "@/lib/sms-history";
import { RetentionCheckins } from "@/components/retention-checkins";
import { EmailCompose } from "@/components/email-compose";
import { KnockoutBadge, ScreeningAnswers } from "@/components/screening-answers";
import { OfferPanel } from "@/components/offer-panel";
import { DocumentsPanel } from "@/components/documents-panel";
import { BackgroundCheckBadge, BackgroundCheckPanel } from "@/components/background-check-panel";
import { parseQuestions, type Answers, type Question } from "@/lib/questions";
import { useServerFn } from "@tanstack/react-start";
import { notifyApplicants } from "@/lib/email.functions";
import { reassignApplicant } from "@/lib/reassign.functions";
import { reassignOptions } from "@/lib/reassign";
import { ScreenFirstCard } from "@/components/screen-first-card";
import { ApprovalCard } from "@/components/approval-card";
import { isHiddenStage } from "@/lib/stages";
import { UserPlus, Users } from "lucide-react";
import { z } from "zod";
import { isTestName, plural, sourceLabel } from "@/lib/display";
import { filterApplicants, SORT_MENU, SORTS, sortApplicants } from "@/lib/applicant-filters";
import { EDUCATION, matchesTags, RESUME_ROLES, SENIORITY, savedResume, skillOptions, tagFilterActive, type TagFilter } from "@/lib/resume-profile";
import { ResumeInsights } from "@/components/resume-insights";
import { FitBadge, FitCard, useFitScoring } from "@/components/fit-card";
import { fitBasis, fitIsStale, parseRequirements, passesMustHavesFilter, screeningSince, visibleFit } from "@/lib/ai-fit";
import { LINKEDIN_ERROR, normalizeLinkedInUrl } from "@/lib/linkedin";
import { useReminderRules } from "@/components/status-reminders-settings";
import { overdueInfo, type Overdue } from "@/lib/status-reminders";
import { ReferralBadge, ReferralPanelRow, useReferrerNames } from "@/components/referral-badge";
import { storeDay } from "@/lib/store-dates";

type SearchKey = "q" | "job" | "source" | "applied" | "attention" | "sort" | "view" | "status" | "filter" | "region" | "store" | "tests" | "overdue" | "contacted" | "noReply" | "interviewWeek" | "role" | "level" | "edu" | "skill" | "musts";

// "?musts=1" can arrive as a number from the address bar; read it as text so the filter still applies.
const flag = z.preprocess((v) => (v === null || v === undefined ? undefined : String(v)), z.string().optional());

export const Route = createFileRoute("/_authenticated/applicants")({
  head: () => ({ meta: [{ title: "Applicants | WerkandMe Hiring" }, { name: "description", content: "Manage applicants and interview scorecards across your stores." }, { property: "og:title", content: "Applicants | WerkandMe Hiring" }, { property: "og:description", content: "Manage applicants and interview scorecards across your stores." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  validateSearch: z.object({
    q: z.string().optional(),
    job: z.string().optional(),
    source: z.string().optional(),
    applied: z.string().optional(),
    attention: flag,
    sort: z.string().optional(),
    view: z.string().optional(),
    status: z.string().optional(),
    filter: z.string().optional(),
    region: z.string().optional(),
    store: z.string().optional(),
    tests: flag,
    overdue: flag,
    contacted: flag,
    noReply: flag,
    interviewWeek: flag,
    role: z.string().max(60).optional(),
    level: z.string().max(60).optional(),
    edu: z.string().max(60).optional(),
    skill: z.string().max(60).optional(),
    musts: flag,
    focus: z.string().optional(),
    applicant: z.string().uuid().optional(),
    tab: z.enum(["overview", "messages", "interview", "offer", "notes", "onboarding"]).optional(),
    interview: z.string().uuid().optional(),
  }),
  component: Applicants,
});

const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

function Applicants() {
  const org = useOrg();
  const qc = useQueryClient();
  const key = ["applicants", org.orgId];
  const { data, isPending } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const [apps, jobs, stores, regions] = await Promise.all([
        supabase.from("applications").select("*").eq("org_id", org.orgId).is("archived_at", null).order("created_at", { ascending: false }),
        supabase.from("jobs").select("id, title, description, requirements, dealership_id, status, questions, hiring_manager, hiring_manager_user_id").eq("org_id", org.orgId),
        supabase.from("dealerships").select("id, name, assistant_name, region_id, timezone").eq("org_id", org.orgId).order("name"),
        supabase.from("regions").select("id, name").eq("org_id", org.orgId).order("name"),
      ]);
      // Filters, sort and tags use the standardized source; the raw tag stays in raw_source.
      return { apps: (apps.data ?? []).map((a) => ({ ...a, raw_source: a.source, source: a.source_channel })), jobs: jobs.data ?? [], stores: stores.data ?? [], regions: regions.data ?? [] };
    },
  });
  const { data: followUpData, isPending: followUpPending, error: followUpError } = useQuery({
    queryKey: ["applicant-follow-up", org.orgId],
    refetchInterval: 30000,
    queryFn: async () => {
      const messages: ContactMessage[] = [];
      const interviews: { application_id: string; starts_at: string; status: string }[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data: rows, error } = await supabase.from("messages").select("application_id, direction, status, created_at, sent_at")
          .eq("org_id", org.orgId).eq("party", "candidate").order("id").range(offset, offset + 999);
        if (error) throw new Error(error.message);
        messages.push(...(rows ?? [])); if ((rows?.length ?? 0) < 1000) break;
      }
      for (let offset = 0; ; offset += 1000) {
        const { data: rows, error } = await supabase.from("interviews").select("application_id, starts_at, status")
          .eq("org_id", org.orgId).order("id").range(offset, offset + 999);
        if (error) throw new Error(error.message);
        interviews.push(...(rows ?? [])); if ((rows?.length ?? 0) < 1000) break;
      }
      return { messages, interviews };
    },
  });
  const { data: referrerRows = [] } = useReferrerNames(org.orgId);
  // Open possible-duplicate matches (RLS scopes to what this person may see), for card tags.
  const { data: dupAppIds = new Set<string>() } = useQuery({
    queryKey: ["open-dup-apps", org.orgId],
    queryFn: async () => {
      const { data: d } = await supabase.from("possible_duplicates").select("record_a_type, record_a_id, record_b_type, record_b_id").eq("org_id", org.orgId).eq("status", "open");
      const ids = new Set<string>();
      for (const r of d ?? []) { if (r.record_a_type === "application") ids.add(r.record_a_id); if (r.record_b_type === "application") ids.add(r.record_b_id); }
      return ids;
    },
  });
  const referrerNames = new Map(referrerRows.map((r) => [r.id, r.employee_name]));
  const urlSearch = Route.useSearch();
  const navigate = Route.useNavigate();
  // Filter changes apply on the first tap: show them right away, while the address updates behind.
  const [pendingSearch, setPendingSearch] = useState<Partial<Record<SearchKey, string | undefined>>>({});
  const search = { ...urlSearch, ...pendingSearch };
  useEffect(() => {
    setPendingSearch((cur) => {
      const left = Object.fromEntries(Object.entries(cur).filter(([k, v]) => (urlSearch as Record<string, unknown>)[k] !== v));
      return Object.keys(left).length === Object.keys(cur).length ? cur : left;
    });
  }, [urlSearch]);
  const set = (patch: Partial<Record<SearchKey, string | undefined>>) => {
    setPendingSearch((cur) => ({ ...cur, ...patch }));
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  };

  const q = search.q ?? "";
  const jobFilter = search.job ?? "all";
  const sourceFilter = search.source ?? "all";
  const applied = search.applied ?? (search.filter === "today" ? "today" : "any");
  const attentionOnly = search.attention === "1";
  const sort = search.sort ?? "newest";
  const view = search.view === "list" ? "list" : "board";
  const region = search.region ?? "all";
  const store = search.store ?? "all";
  const showTests = search.tests === "1";
  const overdueOnly = search.overdue === "1";
  const contacted = search.contacted;
  const noReply = search.noReply;
  const interviewWeek = search.interviewWeek === "1";
  const followUpActive = !!contacted || !!noReply || interviewWeek;
  const tagFilter: TagFilter = { ...(search.role ? { role: search.role } : {}), ...(search.level ? { seniority: search.level } : {}), ...(search.edu ? { education: search.edu } : {}), ...(search.skill ? { skill: search.skill } : {}) };
  const mustsOnly = search.musts === "1";
  const tagsActive = tagFilterActive(tagFilter) || mustsOnly;
  const { data: reminderRules = [] } = useReminderRules(org.orgId);
  const overdueOf = (a: { status: AppStatus; status_changed_at: string | null }) => overdueInfo(a, reminderRules);

  const [selectedLocal, setSelectedLocal] = useState<string | null>(null);
  const selected = search.applicant ?? selectedLocal;
  const setSelected = (id: string | null) => {
    setSelectedLocal(id);
    if (search.applicant) void navigate({ search: (prev) => ({ ...prev, applicant: undefined, tab: undefined, interview: undefined }), replace: true });
  };
  const [expanded, setExpanded] = useState<string[]>([]);
  const [quickAttention, setQuickAttention] = useState(search.focus === "attention");
  const [quickDup, setQuickDup] = useState(false);
  const [aiSearch, setAiSearch] = useState<{ query: string; ids: string[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const aiFind = useServerFn(searchApplicants);
  // Per-user "seen" marks for the red stage dots, kept on this device.
  const [seenKey, setSeenKey] = useState<string | null>(null);
  const [seen, setSeen] = useState<SeenState | null>(null);
  useEffect(() => {
    void supabase.auth.getUser().then(({ data: u }) => {
      if (!u.user) return;
      const k = `applicants-seen:${u.user.id}:${org.orgId}`;
      let s: SeenState | null = null;
      try { s = JSON.parse(localStorage.getItem(k) ?? "null"); } catch { /* reset */ }
      if (!s?.baseline) { s = { baseline: new Date().toISOString(), seen: {} }; localStorage.setItem(k, JSON.stringify(s)); }
      setSeenKey(k); setSeen(s);
    });
  }, [org.orgId]);
  const markSeen = (a: { id: string; status_changed_at: string | null }) => {
    if (!seen || !seenKey || !a.status_changed_at || seen.seen[a.id] === a.status_changed_at) return;
    const next = { ...seen, seen: { ...seen.seen, [a.id]: a.status_changed_at } };
    setSeen(next); localStorage.setItem(seenKey, JSON.stringify(next));
  };
  const openApplicant = (a: { id: string; status_changed_at: string | null }) => { markSeen(a); setSelected(a.id); };
  const [addingManual, setAddingManual] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [bulkMessaging, setBulkMessaging] = useState(false);
  const { data: bulkSettings } = useBulkSettings(org.orgId);
  const [emailing, setEmailing] = useState<string[] | null>(null);
  const [bulkStatus, setBulkStatus] = useState<AppStatus>("screening");
  const toggle = (id: string) => setChecked((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const chosen = (data?.apps ?? []).filter((a) => checked.includes(a.id));
  async function bulkMove() {
    if (!confirmRejection(bulkStatus, checked.length)) return;
    const moving = chosen.filter((a) => a.status !== bulkStatus).map((a) => a.id);
    const { error } = await supabase.from("applications").update({ status: bulkStatus }).in("id", checked);
    if (error) return toast.error(error.message);
    if (moving.length) {
      await supabase.from("application_events").insert(statusEventRows(org.orgId, moving, bulkStatus));
      void notify({ data: { orgId: org.orgId, applicationIds: moving, event: { kind: "status", status: bulkStatus } } }).catch(() => {});
    }
    toast.success(`Moved ${checked.length} applicant${checked.length > 1 ? "s" : ""} to ${STATUS_LABEL[bulkStatus]}.`);
    setChecked([]); qc.invalidateQueries({ queryKey: key });
  }
  function bulkEmail() {
    setEmailing(chosen.map((a) => a.id));
  }
  async function transfer(appId: string, jobId: string) {
    try {
      const { manager, notified } = await reassign({ data: { applicationId: appId, jobId } });
      const told = [notified.inApp && "in hireme", notified.email && "by email", notified.text && "by text"].filter(Boolean);
      toast.success(manager
        ? `Reassigned to ${manager}.${told.length ? ` We let them know ${told.join(", ")}.` : ""} Notes and history came along.`
        : "Moved. That job has no hiring manager yet, so nobody was notified. Notes and history came along.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't reassign this applicant.");
    }
    qc.invalidateQueries({ queryKey: key });
  }
  const regionOf = (storeId: string) => data?.stores.find((s) => s.id === storeId)?.region_id ?? null;
  const regionName = (storeId: string) => data?.regions.find((r) => r.id === regionOf(storeId))?.name ?? null;
  const inRegion = (storeId: string) => region === "all" || (region === "none" ? !regionOf(storeId) : regionOf(storeId) === region);
  const storeOptions = (data?.stores ?? []).filter((s) => inRegion(s.id));
  const job = (id: string) => data?.jobs.find((j) => j.id === id)?.title ?? "";
  const storeName = (id: string) => data?.stores.find((s) => s.id === id)?.name ?? "";
  const fitCutoffs = useFitScoring(org.orgId);
  const fitStaleFor = (a: { job_id: string; ai_fit: unknown; profile: unknown; dealership_id: string }) => {
    const j = data?.jobs.find((x) => x.id === a.job_id);
    const f = visibleFit(a.ai_fit, fitCutoffs.screening, a.dealership_id);
    return !!j && !!f && fitIsStale(f, fitBasis({ requirements: parseRequirements(j.requirements) }, savedResume(a.profile)?.read_at));
  };
  // AI screening is per store: OFF stores show no badges, scores, ranking or filter effects (stored results are kept).
  const screeningAnyOn = (data?.stores ?? []).some((s) => !!screeningSince(fitCutoffs.screening, s.id));

  // "Today" is judged in each applicant's own store time zone, same as the dashboard's New today tile.
  const tzOf = new Map((data?.stores ?? []).map((s) => [s.id, s.timezone]));
  const statusFilter = (STATUSES as readonly string[]).includes(search.status ?? "") ? (search.status as AppStatus) : null;
  const base = (data?.apps ?? []).filter((a) => inRegion(a.dealership_id) && (store === "all" || store.split(",").includes(a.dealership_id)
    || (store === "shared" && a.open_to_other_stores))
    && (showTests || !isTestName(a.full_name))
    && (!statusFilter || a.status === statusFilter)
    && matchesTags(a.profile, tagFilter)
    && (!mustsOnly || passesMustHavesFilter(a, fitCutoffs.screening)));
  const focusAttention = search.focus === "attention";
  const focused = focusAttention ? base.filter((a) => !!a.needs_attention || !!overdueOf(a)) : base;
  const followUps = followUpIndex(followUpData?.messages ?? [], followUpData?.interviews ?? [], Date.now(), (id) => {
    const app = data?.apps.find((a) => a.id === id);
    return data?.stores.find((s) => s.id === app?.dealership_id)?.timezone ?? undefined;
  });
  const readyFocused = followUpActive ? (followUpPending || followUpError ? [] : focused.filter((a) => matchesFollowUp(followUps[a.id], { contacted, noReply, interviewWeek }))) : focused;
  const apps = filterApplicants(overdueOnly ? readyFocused.filter((a) => overdueOf(a)) : readyFocused, { q, jobId: jobFilter, source: sourceFilter, applied, attentionOnly, timeZoneFor: (a) => (a.dealership_id ? tzOf.get(a.dealership_id) : undefined) || "America/Chicago" }, job);
  const sortedApps = sortApplicants(apps.map((a) => ({ ...a, ai_fit: visibleFit(a.ai_fit, fitCutoffs.screening, a.dealership_id) })), sort === "best" && !screeningAnyOn ? "newest" : sort, job, storeName, fitCutoffs);
  const sourceOptions = [...new Set(base.map((a) => a.source).filter(Boolean))].sort((a, b) => sourceLabel(a).localeCompare(sourceLabel(b)));
  const skillChoices = skillOptions((data?.apps ?? []).map((a) => a.profile));
  const filtersActive = !!q.trim() || jobFilter !== "all" || sourceFilter !== "all" || applied !== "any" || attentionOnly || overdueOnly || region !== "all" || store !== "all" || !!statusFilter || followUpActive || tagsActive;
  const activeFilterCount = [region !== "all", jobFilter !== "all", sourceFilter !== "all", applied !== "any", attentionOnly, overdueOnly, !!contacted, !!noReply, interviewWeek, !!search.role, !!search.level, !!search.edu, !!search.skill, mustsOnly].filter(Boolean).length;
  const clearFilters = () => set({ q: undefined, job: undefined, source: undefined, applied: undefined, filter: undefined, attention: undefined, overdue: undefined, region: undefined, store: undefined, status: undefined, contacted: undefined, noReply: undefined, interviewWeek: undefined, role: undefined, level: undefined, edu: undefined, skill: undefined, musts: undefined });

  // Must come after job() and storeName(): they're used while rendering.
  const emailRecipients = (data?.apps ?? [])
    .filter((a) => emailing?.includes(a.id))
    .map((a) => ({ id: a.id, full_name: a.full_name, email: a.email, jobTitle: job(a.job_id), storeName: storeName(a.dealership_id) }));
  const current = data?.apps.find((a) => a.id === selected);
  const dnhRepeats = doNotHireRepeats(data?.apps ?? []);
  // Every other application from the same person, across all stores in the group.
  const otherApps = current?.candidate_id
    ? (data?.apps ?? []).filter((a) => a.candidate_id === current.candidate_id && a.id !== current.id)
      .map((a) => ({ id: a.id, label: `${job(a.job_id)} · ${storeName(a.dealership_id)}`, status: a.status }))
    : [];

  const notify = useServerFn(notifyApplicants);
  const reassign = useServerFn(reassignApplicant);
  async function update(id: string, patch: Database["public"]["Tables"]["applications"]["Update"]) {
    const before = data?.apps.find((a) => a.id === id)?.status;
    if (patch.status && patch.status !== before && !confirmRejection(patch.status, 1)) return false;
    const { data: saved, error } = await supabase.from("applications").update(patch).eq("org_id", org.orgId).eq("id", id).select("id").maybeSingle();
    if (error || !saved) { toast.error(error?.message ?? "This applicant couldn’t be updated. Check your store access and try again."); return false; }
    if (patch.status && patch.status !== before) {
      await supabase.from("application_events").insert(statusEventRows(org.orgId, [id], patch.status));
      void notify({ data: { orgId: org.orgId, applicationIds: [id], event: { kind: "status", status: patch.status } } }).catch(() => {});
    }
    qc.invalidateQueries({ queryKey: key });
    return true;
  }

  const headerBtn = "hover:text-foreground";
  const listHeaders: { label: string; asc: string; desc?: string }[] = [
    { label: "Name", asc: "name", desc: "name_desc" },
    { label: "Job", asc: "job" },
    { label: "Store", asc: "store" },
    { label: "Stage", asc: "stage" },
    { label: "Source", asc: "source" },
    { label: "Applied", asc: "newest", desc: "oldest" },
    { label: "Rating", asc: "rating", desc: "rating_asc" },
  ];

  type CardApp = NonNullable<typeof data>["apps"][number];
  /** Most important flag first; everything else folds into "+N". */
  const cardTags = (a: CardApp, withSource: boolean) => {
    const od = overdueOf(a);
    const kq = parseQuestions(data?.jobs.find((j) => j.id === a.job_id)?.questions);
    const nodes: Partial<Record<CardFlag, React.ReactNode>> = {
      dnh: dnhRepeats.has(a.id) ? <DoNotHireBadge key="dnh" /> : null,
      overdue: od ? <OverdueTag key="od" overdue={od} /> : null,
      attention: a.needs_attention ? <span key="att" className="mt-1 inline-block rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium text-destructive" title={a.needs_attention}>Needs you</span> : null,
      duplicate: dupAppIds.has(a.id) ? <span key="dup" className="mt-1 inline-block rounded-full bg-warning/20 px-2 py-0.5 text-xs font-medium text-warning-foreground">Possible duplicate</span> : null,
      pool: a.in_talent_pool ? <span key="pool" className="mt-1 inline-block rounded-full bg-accent px-2 py-0.5 text-xs font-medium" title={a.pool_reason ?? undefined}>In talent pool</span> : null,
      referral: (a.referrer_id || a.referred_by_text) ? <ReferralBadge key="ref" app={a} names={referrerNames} /> : null,
      source: withSource && a.source ? <span key="src" className="mt-1 inline-block rounded-full bg-accent px-2 py-0.5 text-xs">{sourceLabel(a.source)}</span> : null,
      knockout: a.knockout_failed ? <KnockoutBadge key="ko" questions={kq} answers={(a.answers ?? {}) as Answers} /> : null,
      background: a.background_check_status ? <BackgroundCheckBadge key="bg" status={a.background_check_status} /> : null,
    };
    const { top, rest } = orderCardFlags(Object.fromEntries(Object.entries(nodes).map(([k, v]) => [k, !!v])));
    return <span className="inline-flex flex-wrap items-center gap-1"><FitBadge fit={visibleFit(a.ai_fit, fitCutoffs.screening, a.dealership_id)} cutoffs={fitCutoffs} className="mt-1" />{top && nodes[top]}<TagOverflow tags={rest.map((k) => nodes[k])} /></span>;
  };

  const appliedLabels: Record<string, string> = { today: "Applied today", "7": "Applied in last 7 days", "30": "Applied in last 30 days", month: "Applied this month" };
  const filterChips: { key: SearchKey; label: string }[] = [
    ...(q ? [{ key: "q" as const, label: `Search: ${q}` }] : []),
    ...(statusFilter ? [{ key: "status" as const, label: STATUS_LABEL[statusFilter] }] : []),
    ...(store !== "all" ? [{ key: "store" as const, label: store === "shared" ? "Open to other stores" : store.split(",").map(storeName).join(", ") }] : []),
    ...(region !== "all" ? [{ key: "region" as const, label: data?.regions.find((r) => r.id === region)?.name ?? "No region" }] : []),
    ...(jobFilter !== "all" ? [{ key: "job" as const, label: [...new Set(jobFilter.split(",").map(job))].join(", ") }] : []),
    ...(sourceFilter !== "all" ? [{ key: "source" as const, label: sourceLabel(sourceFilter) }] : []),
    ...(applied !== "any" ? [{ key: "applied" as const, label: appliedLabels[applied] ?? applied }] : []),
    ...(contacted ? [{ key: "contacted" as const, label: contacted === "never" ? "Never contacted" : `Last contacted ${contacted}+ days ago` }] : []),
    ...(noReply ? [{ key: "noReply" as const, label: `No reply in ${noReply}+ days` }] : []),
    ...(interviewWeek ? [{ key: "interviewWeek" as const, label: "Interview this week" }] : []),
    ...(attentionOnly ? [{ key: "attention" as const, label: "Needs attention" }] : []),
    ...(overdueOnly ? [{ key: "overdue" as const, label: "Overdue" }] : []),
    ...(search.role ? [{ key: "role" as const, label: search.role }] : []),
    ...(search.level ? [{ key: "level" as const, label: search.level }] : []),
    ...(search.edu ? [{ key: "edu" as const, label: `${search.edu} or higher` }] : []),
    ...(search.skill ? [{ key: "skill" as const, label: search.skill }] : []),
    ...(mustsOnly && screeningAnyOn ? [{ key: "musts" as const, label: "Meets all must-haves" }] : []),
  ];
  const allDupIds = new Set([...duplicateIds(base), ...dupAppIds]);
  const funnelApps = sortedApps.filter((a) => (!aiSearch || aiSearch.ids.includes(a.id))
    && (!quickAttention || needsAttention(a, followUps[a.id]))
    && (!quickDup || allDupIds.has(a.id))
    );
  const narrowed = !!q.trim() || !!aiSearch || quickAttention || quickDup || filtersActive;
  // Hidden stages (Settings > Applicant routing) only show while someone is in them.
  const stages = narrowed || STATUSES.some(isHiddenStage)
    ? STATUSES.filter((st) => funnelApps.some((a) => a.status === st) || (!narrowed && !isHiddenStage(st)))
    : STATUSES;
  async function runSearch(raw: string) {
    const text = raw.trim();
    if (!text || filterApplicants(base, { q: text }, job).length > 0) return;
    setSearching(true);
    try {
      const res = await aiFind({ data: { orgId: org.orgId, query: text } });
      setAiSearch({ query: text, ids: res.ids }); set({ q: undefined });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Search didn't work."); }
    finally { setSearching(false); }
  }
  const quickBtn = (on: boolean, label: string, toggle: () => void) => (
    <button type="button" aria-pressed={on} onClick={toggle}
      className={cn("inline-flex h-9 items-center gap-2 rounded-full border px-3 text-sm transition", on ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-secondary")}>
      <span className={cn("size-3 rounded-full border-2", on ? "border-background bg-background" : "border-muted-foreground")} />{label}
    </button>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 truncate text-3xl">Applicants</h1>
        {canAddCandidate(org.role, org.isPlatformAdmin) && <Button className="shrink-0 md:hidden" onClick={() => setAddingManual(true)}><UserPlus />Add candidate</Button>}
      </div>

      <div className="flex items-center gap-3">
      <form className="relative min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); void runSearch(String(new FormData(e.currentTarget).get("q") ?? "")); }}>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input name="q" aria-label="Search applicants" placeholder="Search name or skills" value={q} disabled={searching}
          onChange={(e) => set({ q: e.target.value || undefined })} className="h-11 pl-9 pr-10" />
        {searching ? <LoaderCircle className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
          : q && <button type="button" aria-label="Clear search" onClick={() => set({ q: undefined })} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"><X className="size-4" /></button>}
      </form>
        {canAddCandidate(org.role, org.isPlatformAdmin) && <Button className="hidden h-11 shrink-0 md:inline-flex" onClick={() => setAddingManual(true)}><UserPlus />Add candidate</Button>}
      </div>

      <div className="flex items-center gap-2">
        <select aria-label="Store" className={cn(selectCls, "h-10 min-w-0 flex-1")} value={store} onChange={(e) => set({ store: e.target.value === "all" ? undefined : e.target.value })}>
          <option value="all">All stores</option>
          <option value="shared">Open to other stores</option>
          {store.includes(",") && <option value={store}>{store.split(",").map(storeName).join(", ")}</option>}
          {storeOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-10 shrink-0"><SlidersHorizontal />Filters{activeFilterCount > 0 && <span className="rounded-full bg-sapphire px-1.5 text-xs text-primary-foreground">{activeFilterCount}</span>}</Button>
          </PopoverTrigger>
          <PopoverContent align="end" collisionPadding={8} onFocusOutside={(e) => e.preventDefault()} className="flex max-h-[min(80vh,var(--radix-popover-content-available-height))] w-[min(18rem,calc(100vw-1rem))] flex-col gap-3 overflow-y-auto">
            {(data?.regions.length ?? 0) > 0 && (
              <select aria-label="Region" className={cn(selectCls, "w-full")} value={region}
                onChange={(e) => set({ region: e.target.value === "all" ? undefined : e.target.value, ...(store !== "shared" ? { store: undefined } : {}) })}>
                <option value="all">All regions</option>
                {data?.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                <option value="none">No region</option>
              </select>
            )}
            <select aria-label="Job" className={cn(selectCls, "w-full")} value={jobFilter} onChange={(e) => set({ job: e.target.value === "all" ? undefined : e.target.value })}>
              <option value="all">All jobs</option>
              {jobFilter.includes(",") && <option value={jobFilter}>{[...new Set(jobFilter.split(",").map(job))].join(", ")}</option>}
              {(data?.jobs ?? []).map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
            </select>
            <select aria-label="Source" className={cn(selectCls, "w-full")} value={sourceFilter} onChange={(e) => set({ source: e.target.value === "all" ? undefined : e.target.value })}>
              <option value="all">All sources</option>
              {sourceOptions.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}
            </select>
            <select aria-label="Applied" className={cn(selectCls, "w-full")} value={applied} onChange={(e) => set({ applied: e.target.value === "any" ? undefined : e.target.value, filter: undefined })}>
              <option value="any">Applied any time</option>
              <option value="today">Today</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="month">This month</option>
            </select>
            <div className="space-y-1 text-sm text-muted-foreground">From resumes
              <div className="flex flex-col gap-2">
                <select aria-label="Role" className={cn(selectCls, "w-full")} value={search.role ?? ""} onChange={(e) => set({ role: e.target.value || undefined })}>
                  <option value="">Any role</option>
                  {RESUME_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <select aria-label="Seniority" className={cn(selectCls, "w-full")} value={search.level ?? ""} onChange={(e) => set({ level: e.target.value || undefined })}>
                  <option value="">Any seniority</option>
                  {SENIORITY.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <select aria-label="Education" className={cn(selectCls, "w-full")} value={search.edu ?? ""} onChange={(e) => set({ edu: e.target.value || undefined })}>
                  <option value="">Any education</option>
                  {EDUCATION.slice(1).map((r) => <option key={r} value={r}>{r} or higher</option>)}
                </select>
                <select aria-label="Skill or certification" className={cn(selectCls, "w-full")} value={search.skill ?? ""} onChange={(e) => set({ skill: e.target.value || undefined })}>
                  <option value="">Any skill or certification</option>
                  {search.skill && !skillChoices.some((c) => c.toLowerCase() === search.skill!.toLowerCase()) && <option value={search.skill}>{search.skill}</option>}
                  {skillChoices.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            </div>
            <label className="space-y-1 text-sm text-muted-foreground">Last contacted
              <select aria-label="Last contacted" className={cn(selectCls, "w-full")} value={contacted ?? "any"} onChange={(e) => set({ contacted: e.target.value === "any" ? undefined : e.target.value })}>
                <option value="any">Any time</option><option value="3">3+ days ago</option><option value="7">7+ days ago</option><option value="14">14+ days ago</option><option value="never">Never</option>
                {contacted && !["3", "7", "14", "never"].includes(contacted) && <option value={contacted}>{contacted}+ days ago</option>}
              </select>
            </label>
            <label className="space-y-1 text-sm text-muted-foreground">Sort
              <select aria-label="Sort" className={cn(selectCls, "w-full")} value={sort} onChange={(e) => set({ sort: e.target.value === "newest" ? undefined : e.target.value })}>
                {SORT_MENU.filter((s) => s !== "best" || screeningAnyOn).map((s) => <option key={s} value={s}>{SORTS[s]?.label ?? s}</option>)}
                {!(SORT_MENU as readonly string[]).includes(sort) && <option value={sort}>{SORTS[sort]?.label ?? sort}</option>}
              </select>
            </label>
            {screeningAnyOn && <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={mustsOnly} onCheckedChange={(c) => set({ musts: c === true ? "1" : undefined })} />Meets all must-haves
            </label>}
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={interviewWeek} onCheckedChange={(c) => set({ interviewWeek: c === true ? "1" : undefined })} />Interview this week
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={overdueOnly} onCheckedChange={(c) => set({ overdue: c === true ? "1" : undefined })} />Overdue only
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={showTests} onCheckedChange={(c) => set({ tests: c === true ? "1" : undefined })} />Show test applicants
            </label>
          </PopoverContent>
        </Popover>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2" aria-label="Quick filters">
        <div className="flex min-w-0 flex-wrap gap-2">
        {quickBtn(quickAttention, "Needs attention", () => setQuickAttention((v) => !v))}
        {quickBtn(quickDup, "Possible duplicates", () => setQuickDup((v) => !v))}
        </div>
        <Button variant="outline" className="h-9 shrink-0 rounded-full whitespace-nowrap" asChild><Link to="/talent-pool"><Users />Talent pool</Link></Button>
      </div>

      {(filterChips.length > 0 || aiSearch) && <div className="flex flex-wrap items-center gap-2">
        {aiSearch && <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-accent px-3 py-1 text-xs">
          <span className="min-w-0 break-words">Matches: {aiSearch.query}</span><Button variant="ghost" size="icon" className="size-5" aria-label="Remove search" onClick={() => setAiSearch(null)}><X className="size-3" /></Button></span>}
        {filterChips.filter((c) => c.key !== "q").map((chip) => <span key={chip.key} className="inline-flex max-w-full items-center gap-1 rounded-full bg-accent px-3 py-1 text-xs text-foreground">
          <span className="min-w-0 break-words">{chip.label}</span><Button variant="ghost" size="icon" className="size-5 shrink-0" aria-label={`Remove ${chip.label} filter`} onClick={() => set({ [chip.key]: undefined, ...(chip.key === "applied" ? { filter: undefined } : {}) })}><X className="size-3" /></Button>
        </span>)}
        {filtersActive && <button className="text-sm text-sapphire underline" onClick={() => { clearFilters(); setAiSearch(null); }}>Clear all</button>}
      </div>}
      {followUpActive && followUpError && <p role="alert" className="text-sm text-destructive">Couldn't load contact history. <Button variant="link" size="sm" onClick={() => qc.invalidateQueries({ queryKey: ["applicant-follow-up", org.orgId] })}>Try again</Button></p>}

      <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        {isPending ? <span aria-live="polite">Loading applicants…</span> : <span>Showing {funnelApps.length} of {plural(base.length, "applicant")}</span>}
        <label className="flex items-center gap-2">
          <Checkbox aria-label="Select all shown" disabled={isPending || funnelApps.length === 0}
            checked={funnelApps.length > 0 && funnelApps.every((a) => checked.includes(a.id)) ? true : funnelApps.some((a) => checked.includes(a.id)) ? "indeterminate" : false}
            onCheckedChange={(c) => setChecked(selectAllShown(funnelApps.map((a) => a.id), c === true))} />
          Select all shown
        </label>
      </div>

      <AddCandidateDialog open={addingManual} onOpenChange={setAddingManual} orgId={org.orgId} onCreated={() => qc.invalidateQueries({ queryKey: key })}
        stores={(data?.stores ?? []).map((s) => ({ id: s.id, name: s.name }))}
        jobs={(data?.jobs ?? []).filter((j) => j.status === "open").map((j) => ({ id: j.id, title: j.title, dealership_id: j.dealership_id }))} />
      {checked.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-navy p-3 text-navy-foreground shadow-lg">
          <span className="text-sm font-semibold">{checked.length} selected</span>
          <Button size="sm" variant="secondary" onClick={bulkEmail}><Mail />Email them</Button>
          <span className="text-sm">Move to</span>
          <select className="h-8 rounded-md border px-2 text-sm" style={statusSelectStyle(bulkStatus)} value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value as AppStatus)}>
            {STATUSES.filter((s) => (s !== "do_not_hire" || canSetDoNotHire(org.role, org.isPlatformAdmin)) && !isHiddenStage(s)).map((s) => <option key={s} value={s} style={statusSelectStyle(s)}>{STATUS_LABEL[s]}</option>)}
          </select>
          <Button size="sm" variant="secondary" onClick={bulkMove}>Update stage</Button>
          {canSendBulk(org, bulkSettings?.bulk_messaging_enabled ?? false) && <Button size="sm" variant="secondary" onClick={() => setBulkMessaging(true)}><Mail />Send message</Button>}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setChecked([])}><X />Clear</Button>
        </div>
      )}

      {bulkMessaging && canSendBulk(org, bulkSettings?.bulk_messaging_enabled ?? false) && <BulkMessageCompose orgId={org.orgId} applicationIds={checked} onClose={() => { setBulkMessaging(false); }} onSent={() => {}} />}

      <div className="space-y-2">
        {!isPending && stages.length === 0 && <p className="rounded-2xl bg-secondary p-6 text-center text-muted-foreground">No applicants match.</p>}
        {stages.map((st) => {
          const col = funnelApps.filter((a) => a.status === st);
          const open = expanded.includes(st);
          const unseenCount = col.filter((a) => isUnseen(a, seen)).length;
          return (
            <section key={st} className="overflow-hidden rounded-2xl border bg-background shadow-sm">
              <button type="button" aria-expanded={open} onClick={() => setExpanded((e) => open ? e.filter((x) => x !== st) : [...e, st])}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-secondary/60">
                <span className="min-w-0 flex-1 truncate font-semibold">{BOARD_SHORT_LABEL[st] ?? STATUS_LABEL[st]}</span>
                {unseenCount > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-semibold text-destructive-foreground" aria-label={`${unseenCount} not yet reviewed`}>{unseenCount}</span>}
                <span className="text-sm tabular-nums text-muted-foreground">{col.length}</span>
                <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
              </button>
              {open && (
                <div className="divide-y border-t">
                  {col.length === 0 && <p className="px-4 py-4 text-sm text-muted-foreground">No one in this stage.</p>}
                  {col.length > 0 && <label className="flex items-center gap-2 bg-secondary/40 px-4 py-2 text-xs text-muted-foreground">
                    <Checkbox aria-label={`Select all ${STATUS_LABEL[st]}`} checked={col.every((a) => checked.includes(a.id))}
                      onCheckedChange={(c) => setChecked((prev) => c ? [...new Set([...prev, ...col.map((a) => a.id)])] : prev.filter((id) => !col.some((a) => a.id === id)))} />
                    Select everyone in this stage</label>}
                  {col.map((a) => (
                    <div key={a.id} role="button" tabIndex={0} onClick={() => openApplicant(a)} onKeyDown={(e) => e.key === "Enter" && openApplicant(a)}
                      className={cn("flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-secondary/60", checked.includes(a.id) && "bg-accent/50")}>
                      <span className="pt-0.5" onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${a.full_name}`} checked={checked.includes(a.id)} onCheckedChange={() => toggle(a.id)} /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-medium">
                          {isUnseen(a, seen) && <span className="size-2 shrink-0 rounded-full bg-destructive" aria-label="Not yet reviewed" />}
                          <span className="truncate">{a.full_name}</span>
                          {a.linkedin_url && <Linkedin className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has LinkedIn profile" />}
                        </div>
                        <div className="truncate text-sm text-muted-foreground">{job(a.job_id)} · {storeName(a.dealership_id)}</div>
                        {cardTags(a, true)}
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">{new Date(a.created_at).toLocaleDateString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>


      <EmailCompose open={!!emailing} onOpenChange={(o) => !o && setEmailing(null)} orgId={org.orgId}
        recipients={emailRecipients} onSent={() => setChecked([])} />
      <Sheet open={!!current} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg [&>button:first-child]:fixed [&>button:first-child]:z-20 [&>button:first-child]:right-4 [&>button:first-child]:top-4 [&>button:first-child]:flex [&>button:first-child]:size-8 [&>button:first-child]:items-center [&>button:first-child]:justify-center [&>button:first-child]:rounded-full [&>button:first-child]:bg-secondary [&>button:first-child]:opacity-100 [&>button:first-child_svg]:size-5">
          {current && <Profile key={current.id} fitStale={fitStaleFor(current)} app={current} questions={parseQuestions(data?.jobs.find((j) => j.id === current.job_id)?.questions)} jobTitle={job(current.job_id)} storeName={storeName(current.dealership_id)} onUpdate={(p) => update(current.id, p)}
            initialTab={search.tab} interviewId={search.interview} timeZone={tzOf.get(current.dealership_id) || "America/Chicago"}
            isHr={canPostJobs(org.role, org.isPlatformAdmin)} canEditSource={canAddCandidate(org.role, org.isPlatformAdmin)}
            otherApps={otherApps} onOpenApp={setSelected} doNotHireRepeat={dnhRepeats.has(current.id)}
            regionName={regionName(current.dealership_id)}
            transferOptions={reassignOptions(data?.jobs ?? [], current, storeName, regionOf)}
            onTransfer={(jobId) => transfer(current.id, jobId)} orgId={org.orgId}
            assistantName={data?.stores.find((s) => s.id === current.dealership_id)?.assistant_name ?? "Assistant"}
            onRefresh={() => qc.invalidateQueries({ queryKey: key })}
            onEmail={() => setEmailing([current.id])} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

type App = { answers: unknown; profile: unknown; ai_fit: unknown; ai_summary: string | null; id: string; full_name: string; email: string; phone: string | null; linkedin_url: string | null; status: AppStatus; status_changed_at: string | null; in_talent_pool: boolean; pool_reason: string | null; resume_path: string | null;
  open_to_other_stores: boolean; rating: number | null; notes: string | null; source: string; created_at: string;
  hired_at: string | null; start_date: string | null; departed_at: string | null; departure_reason: string | null; ai_paused_at: string | null; needs_attention: string | null;
  background_check_status: string | null; background_check_note: string | null; background_check_updated_at: string | null;
  referrer_id: string | null; referred_by_text: string | null; created_manually?: boolean; created_by?: string | null; source_detail?: string | null;
  dealership_id: string; job_id: string };

const PANEL_TABS = [
  { id: "overview", label: "Overview" },
  { id: "messages", label: "Messages" },
  { id: "interview", label: "Interview" },
  { id: "offer", label: "Offer" },
  { id: "notes", label: "Notes" },
  { id: "onboarding", label: "Onboarding" },
] as const;
type PanelTab = (typeof PANEL_TABS)[number]["id"];
// Remembered for the session so reopening the panel lands on the last tab used.
let lastPanelTab: PanelTab = "overview";

function Profile({ fitStale, canEditSource, doNotHireRepeat, app, questions, jobTitle, storeName, onUpdate, transferOptions, onTransfer, orgId, assistantName, onRefresh, isHr, otherApps, onOpenApp, regionName, onEmail, initialTab, interviewId, timeZone }: { timeZone: string; fitStale: boolean; canEditSource: boolean; doNotHireRepeat: boolean; initialTab?: PanelTab | undefined; interviewId?: string | undefined; questions: Question[]; onEmail: () => void; orgId: string; assistantName: string; onRefresh: () => void; app: App; jobTitle: string; storeName: string; isHr: boolean;
  otherApps: { id: string; label: string; status: AppStatus }[]; onOpenApp: (id: string) => void; regionName: string | null;
  onUpdate: (p: Database["public"]["Tables"]["applications"]["Update"]) => Promise<boolean>; transferOptions: { id: string; label: string; sameRegion: boolean }[]; onTransfer: (jobId: string) => void }) {
  const [target, setTarget] = useState("");
  const [allRegions, setAllRegions] = useState(false);
  // Transfers stay in the candidate's region by default: someone in Grand Rapids won't move to Detroit.
  const visibleTransfers = transferOptions.filter((o) => allRegions || o.sameRegion);
  const hiddenTransfers = transferOptions.length - visibleTransfers.length;
  const { data: reminderRules = [] } = useReminderRules(orgId);
  const [departReason, setDepartReason] = useState(app.departure_reason ?? "");
  const [tab, setTab] = useState<PanelTab>(initialTab ?? lastPanelTab);
  const pickTab = (t: PanelTab) => { lastPanelTab = t; setTab(t); };
  // Four tabs fit on a phone: offer/checks and onboarding live inside the Interview tab.
  const view: PanelTab = tab === "offer" || tab === "onboarding" ? "interview" : tab;
  const visibleTabs = [
    { id: "overview" as PanelTab, label: "Overview" },
    { id: "messages" as PanelTab, label: "Messages" },
    { id: "interview" as PanelTab, label: app.status === "hired" ? "Onboarding" : "Interview" },
    { id: "notes" as PanelTab, label: "Notes" },
  ];
  const fitScoring = useFitScoring(orgId);
  const [editingLinkedin, setEditingLinkedin] = useState(false);
  const [linkedinDraft, setLinkedinDraft] = useState(app.linkedin_url ?? "");
  async function saveLinkedin() {
    const trimmed = linkedinDraft.trim();
    if (trimmed && !normalizeLinkedInUrl(trimmed)) return toast.error(LINKEDIN_ERROR);
    if (await onUpdate({ linkedin_url: normalizeLinkedInUrl(trimmed) })) setEditingLinkedin(false);
  }
  const { data: events = [] } = useQuery({
    queryKey: ["events", app.id, app.status],
    queryFn: async () => {
      const { data, error } = await supabase.from("application_events").select("*").eq("org_id", orgId).eq("application_id", app.id).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const noteQc = useQueryClient();
  const { data: timelineSms = [] } = useQuery({
    queryKey: ["messages", app.id],
    queryFn: async () => (await supabase.from("messages").select("*").eq("org_id", orgId).eq("application_id", app.id).order("created_at")).data ?? [],
  });
  const timeline = [...events.map(e => ({ id: e.id, body: e.message, sender: "", at: e.created_at })),
    ...timelineSms.map(m => ({ id: m.id, body: m.channel === "email" ? `Email${m.subject ? ` — ${m.subject}` : ""}: ${m.body}` : m.body, sender: m.channel === "email" ? m.sender_name || (m.direction === "in" ? m.from_email || app.full_name : m.party === "manager" ? "Hiring team" : assistantName) : smsSender(m, assistantName), at: m.created_at }))]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const { data: noteAuthors = [] } = useQuery({
    queryKey: ["note-authors", orgId],
    queryFn: async () => (await supabase.from("org_members").select("user_id,email").eq("org_id", orgId)).data ?? [],
  });
  const { data: recruiter } = useQuery({ queryKey: ["applicant-recruiter", orgId, app.id], queryFn: async () => {
    const { data } = await supabase.from("applications").select("assigned_recruiter").eq("org_id", orgId).eq("id", app.id).maybeSingle();
    return data?.assigned_recruiter ?? null;
  } });
  const authorLabel = (id: string | null) => noteAuthors.find((m) => m.user_id === id)?.email ?? "Staff member";
  async function saveNote(note: string) {
    const { data: saved, error } = await supabase.rpc("add_applicant_note", { _org: orgId, _app: app.id, _note: note });
    if (error || !saved) { toast.error(error?.message ?? "Note wasn’t saved. Please try again."); return null; }
    noteQc.setQueryData<typeof events>(["events", app.id, app.status], (previous) => [saved, ...(previous ?? [])]);
    onRefresh();
    toast.success("Note saved");
    return { ...saved, author: authorLabel(saved.actor_id) };
  }
  const { data: addedBy } = useQuery({
    queryKey: ["added-by", orgId, app.created_by],
    enabled: !!app.created_manually && !!app.created_by,
    queryFn: async () => (await supabase.from("org_members").select("email").eq("org_id", orgId).eq("user_id", app.created_by!).maybeSingle()).data?.email ?? null,
  });
  async function openResume() {
    if (!app.resume_path) return;
    const { data, error } = await supabase.storage.from("resumes").createSignedUrl(app.resume_path, 300);
    if (error || !data) return toast.error("Resume isn't available yet.");
    window.open(data.signedUrl, "_blank");
  }
  const { data: dup } = useOpenDuplicate(app.id);
  const overdueNow = overdueInfo(app, reminderRules);
  const [texting, setTexting] = useState(false);
  // Top shows the single most important flag, once.
  const topFlag = doNotHireRepeat ? <DoNotHireBadge />
    : overdueNow ? <OverdueTag overdue={overdueNow} />
    : app.needs_attention ? <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium text-destructive" title={app.needs_attention}>Needs you</span>
    : app.in_talent_pool ? <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium" title={app.pool_reason ?? undefined}>In talent pool – {regionName ?? "region"}</span>
    : null;
  return (
    <div>
      {/* Pulled up over the sheet's top padding; mb-0 keeps the email line uncovered. */}
      <div className="sticky -top-6 z-10 -mx-6 -mt-6 space-y-3 border-b bg-background px-6 pb-3 pt-6">
        <SheetHeader><div className="flex items-center gap-2 pr-12"><SheetTitle className="min-w-0 truncate text-2xl">{app.full_name}</SheetTitle></div>
          <p className="text-sm text-muted-foreground">{jobTitle} · {storeName}{regionName ? ` · ${regionName}` : ""}</p>
</SheetHeader>
        <p className="text-xs text-muted-foreground">Assigned recruiter: {recruiter ? noteAuthors.find(m => m.user_id === recruiter)?.email || "Assigned team member" : "Not assigned"}</p>
        <div className="flex items-center gap-2">
          {app.phone && <Button size="sm" variant="outline" className="flex-1" asChild><a href={`tel:${app.phone}`}><Phone />Call</a></Button>}
          <Button size="sm" variant="outline" className="flex-1" onClick={onEmail}><Mail />Email</Button>
          {app.phone && <Button size="sm" variant="outline" className="flex-1" onClick={() => setTexting(true)}><MessageSquare />Text</Button>}
          {app.phone && <TextCompose open={texting} onOpenChange={setTexting} appId={app.id} name={app.full_name} onSent={onRefresh} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {app.linkedin_url && <Button size="sm" variant="outline" asChild><a href={app.linkedin_url} target="_blank" rel="noreferrer"><Linkedin />LinkedIn</a></Button>}
          <select aria-label="Stage" className="h-9 rounded-md border px-2 text-sm" style={statusSelectStyle(app.status)} value={app.status}
            onChange={(e) => onUpdate({ status: e.target.value as AppStatus })}>
            {STATUSES.filter((s) => app.status === s || ((s !== "do_not_hire" || isHr) && !isHiddenStage(s))).map((s) => <option key={s} value={s} style={statusSelectStyle(s)}>{STATUS_LABEL[s]}</option>)}
            {!(STATUSES as readonly string[]).includes(app.status) && <option value={app.status}>{STATUS_LABEL[app.status]}</option>}
          </select>
          {topFlag}
          {/* Duplicate review is an action, so it always shows alongside other flags. */}
          {dup && <PossibleDuplicateTag appId={app.id} />}
          {isHr && !app.in_talent_pool && regionName && app.status !== "hired" && app.status !== "do_not_hire" && (
            <Button size="sm" variant="outline" onClick={async () => {
              const reason = window.prompt("Move to talent pool. Reason (optional):", "");
              if (reason === null) return;
              const { error } = await supabase.rpc("return_to_talent_pool", { _app: app.id, ...(reason.trim() ? { _reason: reason.trim() } : {}) });
              if (error) return toast.error(error.message);
              toast.success(`Moved to the ${regionName} talent pool.`);
              onRefresh();
            }}>Move to talent pool</Button>
          )}
          <div className="flex gap-0.5" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} aria-label={`${n} stars`} onClick={() => onUpdate({ rating: n })}>
                <Star className={cn("size-4", (app.rating ?? 0) >= n ? "fill-chartreuse text-chartreuse" : "text-muted-foreground")} />
              </button>
            ))}
          </div>
        </div>
        <div className="flex text-sm" aria-label="Applicant tabs">
          {visibleTabs.map((t) => (
            <Button variant="ghost" key={t.id} onClick={() => pickTab(t.id)}
              className={cn("h-auto flex-1 rounded-none whitespace-nowrap border-b-2 px-1 py-2.5 text-sm font-medium hover:bg-transparent", view === t.id ? "border-sapphire text-sapphire" : "border-transparent text-muted-foreground")}>
              {t.label}</Button>
          ))}
        </div>
      </div>

      <div className={cn("pt-4", view === "overview" ? "space-y-4" : "space-y-6")}>
        {view === "overview" && (
          <>
            <div className="text-sm text-muted-foreground">{app.email}{app.phone ? ` · ${app.phone}` : ""}</div>
            {app.created_manually && <p className="text-xs text-muted-foreground">Added by {addedBy ?? "a team member"}</p>}
            <ReferralPanelRow app={app} orgId={orgId} isHr={isHr} onLink={(id) => onUpdate({ referrer_id: id })} />
            {app.in_talent_pool && app.pool_reason && <p className="text-xs text-muted-foreground">Talent pool reason: {app.pool_reason}</p>}
            {screeningSince(fitScoring.screening, app.dealership_id) && <FitCard appId={app.id} fit={visibleFit(app.ai_fit, fitScoring.screening, app.dealership_id)} jobTitle={jobTitle} stale={fitStale} cutoffs={fitScoring} onRefresh={onRefresh} />}
            <ResumeInsights app={app} onOpen={openResume} onRefresh={onRefresh} />
            <div className="flex items-center justify-between gap-2 rounded-xl border bg-background p-3 text-sm">
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">LinkedIn profile</div>
                {editingLinkedin ? (
                  <div className="mt-1 flex items-center gap-2">
                    <Input className="h-8" placeholder="https://www.linkedin.com/in/yourname" value={linkedinDraft} onChange={(e) => setLinkedinDraft(e.target.value)} />
                    <Button size="sm" onClick={saveLinkedin}>Save</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setEditingLinkedin(false); setLinkedinDraft(app.linkedin_url ?? ""); }}>Cancel</Button>
                  </div>
                ) : app.linkedin_url ? (
                  <a href={app.linkedin_url} target="_blank" rel="noreferrer" className="mt-0.5 block truncate text-sapphire underline">{app.linkedin_url}</a>
                ) : (
                  <div className="mt-0.5 text-muted-foreground">Not provided</div>
                )}
              </div>
              {!editingLinkedin && (
                <Button size="sm" variant="outline" onClick={() => { setLinkedinDraft(app.linkedin_url ?? ""); setEditingLinkedin(true); }}><Pencil />Edit</Button>
              )}
            </div>
            {app.ai_summary && <p className="rounded-xl border bg-background p-3 text-sm">{app.ai_summary}</p>}
            <ScreeningAnswers questions={questions} answers={(app.answers ?? {}) as Answers} />
            <ProfileFacts profile={app.profile as Record<string, unknown>} />
            {otherApps.length > 0 && (
              <div className="rounded-xl border bg-background p-3">
                <div className="mb-2 text-sm font-semibold">Also applied for</div>
                <div className="space-y-1">
                  {otherApps.map((o) => (
                    <button key={o.id} onClick={() => onOpenApp(o.id)}
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-secondary">
                      <span>{o.label}</span>
                      <StatusPill status={o.status} />
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">Each application keeps its own stage, so you can pass on one without closing the others.</p>
              </div>
            )}
            <div className="rounded-xl border bg-background p-3 text-sm" title={app.source_detail ?? undefined}>
              <div className="mb-1 text-xs text-muted-foreground">Source</div>
              {canEditSource ? (
                <select aria-label="Source" className="h-9 w-full rounded-md border bg-accent px-2 text-sm" value={app.source}
                  onChange={(e) => onUpdate({ source_channel: e.target.value })}>
                  {SOURCE_CHANNELS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              ) : <div>{app.source}</div>}
            </div>
            <label className="flex items-center justify-between rounded-xl border bg-background p-3 text-sm">
              <span><b>Open to other stores</b><br /><span className="text-muted-foreground">Other stores in your group can reach out. Never shared outside your group.</span></span>
              <Switch checked={app.open_to_other_stores} onCheckedChange={(c) => onUpdate({ open_to_other_stores: c })} />
            </label>
            <ScreenFirstCard orgId={orgId} app={app} isHr={isHr} onRefresh={onRefresh} />
            <ApprovalCard appId={app.id} status={app.status} onRefresh={onRefresh} />
            <div className="rounded-xl border bg-background p-3">
              <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><ArrowRightLeft className="size-4" />Reassign to</div>
              <p className="mb-2 text-xs text-muted-foreground">Hand them to another manager. They move to that manager's opening, and the manager gets a heads-up. Notes, rating and history come along.</p>
              <div className="flex gap-2">
                <select className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">{visibleTransfers.length ? "Pick a manager..." : "No open jobs in this region"}</option>
                  {visibleTransfers.map((o) => <option key={o.id} value={o.id}>{o.label}{allRegions && !o.sameRegion ? " (other region)" : ""}</option>)}
                </select>
                <Button size="sm" disabled={!target} onClick={() => { onTransfer(target); setTarget(""); }}>Reassign</Button>
              </div>
              {(hiddenTransfers > 0 || allRegions) && (
                <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox checked={allRegions} onCheckedChange={(c) => { setAllRegions(c === true); setTarget(""); }} />
                  Show jobs in other regions{hiddenTransfers > 0 && !allRegions ? ` (${hiddenTransfers})` : ""}
                </label>
              )}
            </div>
            {(app.status === "hired" || app.hired_at) && (
              <div className="space-y-3 rounded-xl border bg-background p-3">
                <div className="flex items-center gap-2 text-sm font-semibold"><UserCheck className="size-4 text-lime" />Hiring & retention</div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div><div className="text-xs text-muted-foreground">Hired on</div>
                    <div>{app.hired_at ? new Date(app.hired_at).toLocaleDateString() : "—"}</div></div>
                  <div><div className="text-xs text-muted-foreground">Start date</div>
                    {isHr && !app.departed_at
                      ? <Input type="date" className="h-8" defaultValue={app.start_date ?? ""} onBlur={(e) => e.target.value !== (app.start_date ?? "") && onUpdate({ start_date: e.target.value || null })} />
                      : <div>{app.start_date ? new Date(app.start_date + "T00:00:00").toLocaleDateString() : "—"}</div>}</div>
                </div>
                <RetentionCheckins timeZone={timeZone} orgId={orgId} appId={app.id} name={app.full_name} startDate={app.start_date} hiredAt={app.hired_at}
                  departedAt={app.departed_at} canRecord={isHr} onDeparted={(d) => onUpdate({ departed_at: d })} />
                {app.departed_at ? (
                  <p className="rounded-lg bg-destructive/10 p-2 text-sm">
                    Departed {new Date(app.departed_at + "T00:00:00").toLocaleDateString()}{app.departure_reason ? ` — ${app.departure_reason}` : ""}
                    {isHr && <button className="ml-2 text-xs text-sapphire underline" onClick={() => onUpdate({ departed_at: null, departure_reason: null })}>Undo</button>}
                  </p>
                ) : isHr && (
                  <div className="space-y-2">
                    <Input placeholder="Reason for leaving (optional)" value={departReason} onChange={(e) => setDepartReason(e.target.value)} />
                    <Button size="sm" variant="outline" onClick={() => {
                      const today = storeDay(Date.now(), timeZone);
                      onUpdate({ departed_at: today, departure_reason: departReason || null });
                      toast.success(`Marked ${app.full_name} as departed.`);
                    }}>Mark as departed</Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {view === "messages" && (
          <AssistantThreads appId={app.id} orgId={orgId} assistantName={assistantName} onChanged={onRefresh} paused={!!app.ai_paused_at} needsAttention={app.needs_attention} />
        )}

        {view === "interview" && (
          <>
          {app.status === "hired" && <OnboardingPanel appId={app.id} timeZone={timeZone} />}
          <InterviewsPanel appId={app.id} orgId={orgId} timeZone={timeZone} focusInterviewId={interviewId} title={`Interview: ${app.full_name} (${jobTitle})`} onChanged={onRefresh} />
            <BackgroundCheckPanel key={app.id} orgId={orgId} appId={app.id} status={app.background_check_status} note={app.background_check_note}
              updatedAt={app.background_check_updated_at} canEdit={isHr} onChanged={onRefresh} />
            {app.status !== "rejected" && !app.departed_at && (
              <>
                <ApprovalCard appId={app.id} status={app.status} onRefresh={onRefresh} />
                <OfferPanel orgId={orgId} appId={app.id} jobTitle={jobTitle} defaultPay={null} hasPhone={!!app.phone} applicantName={app.full_name} onChanged={onRefresh} />
                <DocumentsPanel timeZone={timeZone} orgId={orgId} appId={app.id} jobTitle={jobTitle} hasPhone={!!app.phone} />
              </>
            )}
          </>
        )}


        {view === "notes" && (
          <>
            <ApplicantNotes key={app.id} initialNotes={app.notes} notes={events.filter((e) => e.kind === "note").map((e) => ({ ...e, author: authorLabel(e.actor_id) }))} onSave={saveNote} />
            <div>
              <div className="mb-2 text-sm font-semibold">Timeline</div>
              <ol className="space-y-2 border-l pl-4 text-sm">
                {timeline.map((e) => (
                  <li key={e.id} className="[overflow-wrap:anywhere]"><div>{e.sender && <span className="font-medium">{e.sender}: </span>}{e.body}</div><div className="text-xs text-muted-foreground">{new Date(e.at).toLocaleString()}</div></li>
                ))}
              </ol>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const FACT_LABELS: Record<string, string> = { current_title: "Current title", years_experience: "Experience (yrs)", certifications: "Certifications",
  availability: "Availability", desired_pay: "Desired pay", earliest_start: "Earliest start", has_drivers_license: "Driver's license",
  past_employers: "Past employers", skills: "Skills", city: "City", facts: "Other notes" };
function ProfileFacts({ profile }: { profile: Record<string, unknown> }) {
  const rows = Object.entries(profile ?? {}).filter(([k, v]) => FACT_LABELS[k] && v !== null && v !== "" && !(Array.isArray(v) && !v.length));
  if (!rows.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-2 rounded-xl border bg-background p-3 text-sm">
      {rows.map(([k, v]) => (
        <div key={k}><dt className="text-xs text-muted-foreground">{FACT_LABELS[k]}</dt>
          <dd>{Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}</dd></div>
      ))}
    </dl>
  );
}

function DoNotHireBadge() {
  return (
    <span className="mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold" style={{ backgroundColor: STATUS_COLOR.do_not_hire, color: "#FFFFFF" }}
      title="This person is marked Do Not Hire on another application in your group.">⚠ Previously Do Not Hire</span>
  );
}

function OverdueTag({ overdue }: { overdue: Overdue | null }) {
  if (!overdue) return null;
  return (
    <span className="ml-1 mt-1 inline-flex items-center gap-1 rounded-full bg-warning/20 px-2 py-0.5 text-xs font-medium text-warning-foreground"
      title="Past this stage's reminder limit (set on Status rules).">Overdue · {overdue.label}</span>
  );
}
