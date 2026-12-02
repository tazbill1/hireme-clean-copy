import { inStoreDateRange, storeDateQueryBound } from "@/lib/store-dates";
import { MAX_REPLY_CHARS } from "@/lib/ask-markdown";
import { CLOSED_STATUSES, STATUSES } from "@/lib/jobs";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import {
  applicantPath,
  askSystemPrompt,
  pipelineReport,
  rankCandidates,
  safeApplicant,
  type Report,
  type ApplicantRow,
  type ScorecardRow,
} from "@/lib/gm-assistant";
import { type AskAction, type SavedAskAction } from "@/lib/ask-actions";
import { askPlanStepsSchema, type SavedAskPlan } from "@/lib/ask-plans";

const APP_FIELDS =
  "id, full_name, status, rating, created_at, knockout_failed, ai_summary, ai_fit, dealership_id, jobs!inner(title, department), dealerships!applications_dealership_id_fkey(name, timezone)";

const NONE = "00000000-0000-0000-0000-000000000000";

// PostgREST filter values can't carry commas, parens or wildcards from the AI.
const clean = (s: string) => s.replace(/[,()%*\\]/g, " ").trim().slice(0, 60);

const askInput = z.object({
  orgId: z.string().uuid(),
  timeZone: z.string().max(64),
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(6000) }))
    .min(1)
    .max(30),
  mentions: z.array(z.object({ id: z.string().uuid(), name: z.string().max(120) })).max(10).default([]),
});

/** Manager "Ask" chat. Read-only, and every lookup runs as the signed-in user, so the
 * database's store access rules decide what the AI can see. */
export const askHiringAssistant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: z.input<typeof askInput>) => askInput.parse(i))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const orgId = data.orgId;
    const ambiguousIds = new Set<string>();
    // The group's own fit cutoffs, so Ask shows the same score and label as the applicants list.
    // Plus the per-store AI screening switch: OFF stores (or an unreadable setting) show no fit at all.
    const { fitScoringFrom, aiScreeningFrom } = await import("@/lib/ai-fit");
    const { data: msRow, error: msError } = await sb.from("messaging_settings").select("automations").eq("org_id", orgId).maybeSingle();
    const fitCutoffs = { ...fitScoringFrom(msRow?.automations), screening: aiScreeningFrom(msError ? null : msRow?.automations) };
    let oversizedGroup = false;
    const { askGatewayTool: tool } = await import("@/lib/ask-gateway.server");
    const { friendlyAiError } = await import(
      "@/lib/assistant.server"
    );

    async function storeIds(store?: string | null) {
      if (!store) return null;
      const { data: rows } = await sb
        .from("dealerships")
        .select("id")
        .eq("org_id", orgId)
        .ilike("name", `%${clean(store)}%`);
      return (rows ?? []).map((r) => r.id);
    }
    async function scorecards(ids: string[]) {
      if (!ids.length) return [] as (ScorecardRow & { author_id: string | null })[];
      const { data: rows } = await sb
        .from("interview_scorecards")
        .select("application_id, author_id, answers, recommendation, submitted_at")
        .eq("org_id", orgId).in("application_id", ids);
      return rows ?? [];
    }
    async function applicants(f: {
      role?: string | null;
      store?: string | null;
      stage?: string | null;
      name?: string | null;
      applied_after?: string | null;
      applied_before?: string | null;
      manager?: string | null;
      unheard_days?: number | null;
      limit: number;
      openOnly?: boolean;
    }) {
      let q = sb.from("applications").select(APP_FIELDS).eq("org_id", orgId).is("archived_at", null).is("merged_into_id", null);
      if (f.role) {
        const r = clean(f.role);
        q = q.or(`title.ilike.%${r}%,department.ilike.%${r}%`, { referencedTable: "jobs" });
      }
      const stores = await storeIds(f.store);
      if (stores) q = q.in("dealership_id", stores.length ? stores : [NONE]);
      if (f.stage) q = q.eq("status", f.stage as any);
      if (f.openOnly) q = q.not("status", "in", `(${CLOSED_STATUSES.join(",")})`);
      if (f.name) q = q.ilike("full_name", `%${clean(f.name)}%`);
      if (f.applied_after) q = q.gte("created_at", storeDateQueryBound(f.applied_after));
      if (f.applied_before) q = q.lt("created_at", storeDateQueryBound(f.applied_before, true));
      if (f.manager) {
        const { data: jobs, error } = await sb.from("jobs").select("id").eq("org_id", orgId).ilike("hiring_manager", `%${clean(f.manager)}%`);
        if (error) throw new Error("Couldn't verify the assigned manager.");
        q = q.in("job_id", (jobs ?? []).map((job) => job.id).concat(NONE));
      }
      const { data: rows, error } = await q.order("created_at", { ascending: false }).limit(f.unheard_days || f.applied_after || f.applied_before ? 5001 : f.limit);
      if (error) throw new Error(error.message);
      const candidates = (rows ?? []) as unknown as ApplicantRow[];
      if (candidates.length > 5000) throw new Error("Too many applicants to check safely. Narrow your store or stage.");
      let filtered = candidates.filter((a) => inStoreDateRange(a.created_at, f.applied_after, f.applied_before, a.dealerships?.timezone));
      if (f.unheard_days) {
        if (filtered.length > 5000) throw new Error("Too many applicants to check safely. Narrow your store or stage.");
        const cutoff = Date.now() - f.unheard_days * 86400000;
        const recent = new Set<string>();
        for (let offset = 0; ; offset += 1000) {
          const { data: contacts, error } = await sb.from("messages").select("application_id,sent_at,created_at").eq("org_id", orgId).eq("party", "candidate").eq("direction", "out").in("status", ["sent", "delivered", "simulated"]).or(`sent_at.gte.${new Date(cutoff).toISOString()},created_at.gte.${new Date(cutoff).toISOString()}`).order("id").range(offset, offset + 999);
          if (error) throw new Error("Couldn't verify last contact. Nothing was proposed.");
          for (const contact of contacts ?? []) if (contact.application_id && Date.parse(contact.sent_at ?? contact.created_at) > cutoff) recent.add(contact.application_id);
          if ((contacts ?? []).length < 1000) break;
        }
        filtered = filtered.filter((app) => Date.parse(app.created_at) <= cutoff && !recent.has(app.id)).slice(0, f.limit);
      }
      return filtered.slice(0, f.limit);
    }

    const reports: Report[] = [];
    const proposals: SavedAskAction[] = [];
    const { proposeAssistantAction } = await import("@/lib/assistant-actions.server");
    const stage = z.enum(STATUSES);
    const tools = {
      search_applicants: tool({
        description:
          "Find applicants at the user's stores. All filters optional. role matches job title or department (e.g. 'service', 'sales', 'technician').",
        inputSchema: z.object({
          role: z.string().nullable(),
          store: z.string().nullable().describe("Part of a store name"),
          stage: stage.nullable(),
          name: z.string().nullable(),
          applied_after: z.string().nullable().describe("ISO date"),
          applied_before: z.string().nullable().describe("ISO date"),
          manager: z.string().nullable().describe("Assigned job hiring manager name, not applicant name"),
          unheard_days: z.number().int().min(1).max(365).nullable().describe("No delivered candidate contact for this many days, including never contacted applicants old enough"),
        }),
        execute: async (f) => {
          const rows = await applicants({ ...f, limit: 40 });
          oversizedGroup = rows.length > 25;
          if (f.name && rows.length > 1) for (const row of rows) ambiguousIds.add(row.id);
          const cards = await scorecards(rows.map((r) => r.id));
          return { count: rows.length, plan_limit: 25, over_plan_limit: oversizedGroup, choose_applicant_first: !!f.name && rows.length > 1, applicants: rows.map((r) => safeApplicant(r, cards, fitCutoffs)) };
        },
      }),
      find_top_candidates: tool({
        description:
          "Best fit / strongest open (not hired or rejected) applicants for a role, best first: ranked by the same final fit score shown on the applicants list, then interview feedback, rating, stage and how recent. Use this for any best-fit question.",
        inputSchema: z.object({
          role: z.string().describe("e.g. 'service', 'sales', 'technician'"),
          store: z.string().nullable(),
          count: z.number().int().min(1).max(10),
        }),
        execute: async (f) => {
          const rows = await applicants({ role: f.role, store: f.store, limit: 200, openOnly: true });
          const cards = await scorecards(rows.map((r) => r.id));
          const best = rankCandidates(rows, cards, Date.now(), fitCutoffs).slice(0, f.count);
          // Stored fit results only, trimmed so the answer comes back quickly.
          return { looked_at: rows.length, order_is_final: true, candidates: best.map((r, i) => {
            const { applied: _a, time_zone: _t, summary, ...rest } = safeApplicant(r, cards, fitCutoffs);
            return { rank: i + 1, ...rest, summary: summary ? summary.slice(0, 200) : null };
          }) };
        },
      }),
      list_interviews: tool({
        description: "Interviews at the user's stores between two dates (ISO), oldest first.",
        inputSchema: z.object({ from: z.string(), to: z.string(), store: z.string().nullable() }),
        execute: async (f) => {
          let q = sb
            .from("interviews")
            .select(`starts_at, status, created_by, applications!inner(${APP_FIELDS})`)
            .eq("org_id", orgId)
            .gte("starts_at", storeDateQueryBound(f.from))
            .lt("starts_at", storeDateQueryBound(f.to, true));
          const stores = await storeIds(f.store);
          if (stores) q = q.in("applications.dealership_id", stores.length ? stores : [NONE]);
          const { data: rows, error } = await q.order("starts_at").limit(100);
          if (error) throw new Error(error.message);
          const list = (rows ?? []) as unknown as {
            starts_at: string;
            status: string;
            created_by: string | null;
            applications: ApplicantRow;
          }[];
          const matched = list.filter((i) => inStoreDateRange(i.starts_at, f.from, f.to, i.applications.dealerships?.timezone));
          const cards = await scorecards(matched.map((r) => r.applications.id));
          return {
            count: matched.length,
            interviews: matched.map((r) => ({
              when: r.starts_at,
              status: r.status,
              you_booked: r.created_by === context.userId,
              you_scored: cards.some(
                (c) => c.application_id === r.applications.id && c.author_id === context.userId,
              ),
              applicant: safeApplicant(r.applications, cards, fitCutoffs),
            })),
          };
        },
      }),
      pipeline_report: tool({
        description:
          "Shows the user a table of applicant counts per stage (New, Screening, Interview, Offer, and Hired / Not selected when include_closed), one row per store, region or role. Filters optional; dates filter by when people applied.",
        inputSchema: z.object({
          title: z.string().describe("Short report title, e.g. 'Technician pipeline by store'"),
          group_by: z.enum(["store", "region", "role"]),
          role: z.string().nullable().describe("Job title or department words, e.g. 'tech'"),
          store: z.string().nullable(),
          region: z.string().nullable(),
          applied_after: z.string().nullable().describe("ISO date"),
          applied_before: z.string().nullable().describe("ISO date"),
          include_closed: z.boolean().describe("Also count Hired and Not selected"),
          chart: z.boolean().describe("Add a bar chart"),
        }),
        execute: async (f) => {
          let q = sb
            .from("applications")
            .select("full_name, status, created_at, dealership_id, jobs!inner(title, department), dealerships!applications_dealership_id_fkey(name, timezone, regions(name))")
            .eq("org_id", orgId);
          if (f.role) {
            const r = clean(f.role);
            q = q.or(`title.ilike.%${r}%,department.ilike.%${r}%`, { referencedTable: "jobs" });
          }
          const stores = await storeIds(f.store);
          if (stores) q = q.in("dealership_id", stores.length ? stores : [NONE]);
          if (f.region) {
            const { data: regs } = await sb.from("regions").select("id").eq("org_id", orgId).ilike("name", `%${clean(f.region)}%`);
            const { data: inRegion } = await sb
              .from("dealerships")
              .select("id")
              .eq("org_id", orgId)
              .in("region_id", (regs ?? []).map((r) => r.id).concat(NONE));
            q = q.in("dealership_id", (inRegion ?? []).map((d) => d.id).concat(NONE));
          }
          if (f.applied_after) q = q.gte("created_at", storeDateQueryBound(f.applied_after));
          if (f.applied_before) q = q.lt("created_at", storeDateQueryBound(f.applied_before, true));
          const { data: rows, error } = await q.limit(5000);
          if (error) throw new Error(error.message);
          const { isTestName } = await import("@/lib/display");
          const list = ((rows ?? []) as unknown as {
            full_name: string;
            created_at: string;
            status: string;
            dealership_id: string | null;
            jobs: { title: string } | null;
            dealerships: { name: string; timezone: string | null; regions: { name: string } | null } | null;
          }[]).filter((r) => !isTestName(r.full_name) && inStoreDateRange(r.created_at, f.applied_after, f.applied_before, r.dealerships?.timezone));
          const filters = [
            f.role && `role: ${f.role}`,
            f.store && `store: ${f.store}`,
            f.region && `region: ${f.region}`,
            f.applied_after && `applied from ${f.applied_after.slice(0, 10)}`,
            f.applied_before && `applied before ${f.applied_before.slice(0, 10)}`,
            f.include_closed ? "includes hired and not selected" : "open applicants only",
          ].filter(Boolean);
          const report = pipelineReport(
            list.map((r) => ({
              status: r.status,
              storeId: r.dealership_id,
              store: r.dealerships?.name ?? null,
              region: r.dealerships?.regions?.name ?? null,
              role: r.jobs?.title ?? null,
            })),
            {
              title: f.title,
              subtitle: filters.join(" · "),
              groupBy: f.group_by,
              includeClosed: f.include_closed,
              chart: f.chart,
            },
          );
          reports.push(report);
          return { shown_to_user: true, total: report.total, columns: report.columns, rows: report.rows.map((r) => [r.label, ...r.cells]) };
        },
      }),
      get_applicant: tool({
        description: "More detail on one applicant by id: what they told us, interviews, feedback.",
        inputSchema: z.object({ id: z.string().uuid() }),
        execute: async ({ id }) => {
          const { data: row } = await sb
            .from("applications")
            .select(`${APP_FIELDS}, profile, background_check_status, notes`)
            .eq("id", id).eq("org_id", orgId)
            .maybeSingle();
          if (!row) return { error: "Not found or not at one of your stores." };
          const [{ data: ivs }, cards] = await Promise.all([
            sb.from("interviews").select("id, starts_at, status").eq("application_id", id).order("starts_at"),
            scorecards([id]),
          ]);
          const r = row as unknown as ApplicantRow & {
            profile: unknown;
            background_check_status: string | null;
            notes: string | null;
          };
          return {
            ...safeApplicant(r, cards, fitCutoffs),
            profile: r.profile,
            background_check: r.background_check_status,
            notes: r.notes?.slice(0, 800) ?? null,
            interviews: ivs ?? [],
            link: applicantPath(id),
          };
        },
      }),
      propose_update: tool({
        description:
          "Propose changes to applicants for the user to confirm: notes, a stage move, a text, an interview booking, applicant star rating, or the user's own interview feedback. Nothing is saved until the user taps Confirm. Use the applicant ids from the message or from search. Feedback needs an interview id from get_applicant.",
        inputSchema: z.object({
          actions: z.array(
            z.object({
              kind: z.enum(["note", "stage", "feedback", "text", "interview", "rating"]),
              applicant_id: z.string().uuid(),
              note: z.string().nullable(),
              stage: stage.nullable(),
              interview_id: z.string().uuid().nullable(),
              rating: z.number().int().min(1).max(5).nullable(),
              recommendation: z.enum(["hire", "maybe", "pass"]).nullable(),
              starts_at: z.string().nullable().describe("Explicit interview ISO datetime with UTC offset. Ask for date/time if missing."),
              time_zone: z.string().nullable().describe("IANA time zone for the confirmed interview time"),
            }),
          ).min(1).max(25),
        }),
        execute: async ({ actions }) => {
          if (oversizedGroup || proposals.length + actions.length > 25) return { problems: ["A plan is limited to 25 steps. Narrow your request; no steps were proposed."] };
          if (actions.length > 1 && actions.some((a) => a.kind === "feedback")) return { problems: ["Plans use only stage, text, note, interview and applicant rating actions. Request interview feedback separately."] };
          const ids = [...new Set(actions.map((a) => a.applicant_id))];
          const { data: apps } = await sb.from("applications").select("id, full_name, status").eq("org_id", orgId).in("id", ids);
          const byId = new Map((apps ?? []).map((a) => [a.id, a]));
          const out: AskAction[] = [];
          const problems: string[] = [];
          for (const a of actions) {
            if (ambiguousIds.has(a.applicant_id) && !data.mentions.some((m) => m.id === a.applicant_id)) {
              problems.push("More than one applicant matches. Ask which applicant before proposing an action.");
              continue;
            }
            const app = byId.get(a.applicant_id);
            if (!app) { problems.push(`Applicant ${a.applicant_id} isn't at one of your stores.`); continue; }
            const name = app.full_name;
            if (a.kind === "note" && a.note?.trim()) out.push({ kind: "note", appId: app.id, name, text: a.note.trim().slice(0, 2000) });
            else if (a.kind === "text" && a.note?.trim()) out.push({ kind: "text", appId: app.id, name, text: a.note.trim() });
            else if (a.kind === "rating" && a.rating) out.push({ kind: "rating", appId: app.id, name, rating: a.rating });
            else if (a.kind === "interview" && a.starts_at && a.time_zone) {
              out.push({ kind: "interview", appId: app.id, name, startsAt: a.starts_at, timeZone: a.time_zone });
              // Booking never moves the stage; offer the move as its own step to confirm or skip.
              if (["new", "screening"].includes(app.status) && !actions.some((x) => x.kind === "stage" && x.applicant_id === app.id))
                out.push({ kind: "stage", appId: app.id, name, to: "interview" });
            }
            else if (a.kind === "stage" && a.stage) {
              if (a.stage === app.status) problems.push(`${name} is already in that stage.`);
              else out.push({ kind: "stage", appId: app.id, name, to: a.stage });
            } else if (a.kind === "feedback") {
              const { data: iv } = a.interview_id
                ? await sb.from("interviews").select("id").eq("id", a.interview_id).eq("application_id", app.id).maybeSingle()
                : { data: null };
              if (!iv) problems.push(`${name} has no matching interview to attach feedback to.`);
              else out.push({ kind: "feedback", appId: app.id, name, interviewId: iv.id, rating: a.rating, recommendation: a.recommendation, notes: (a.note ?? "").trim().slice(0, 2000) });
            } else problems.push(`Missing details for ${name}.`);
          }
          for (const action of out) {
            try { proposals.push(await proposeAssistantAction(sb, orgId, context.userId, action)); }
            catch (e) { problems.push(e instanceof Error ? e.message : "Not allowed to propose this action."); }
          }
          return { shown_to_user_for_confirmation: proposals.length, problems };
        },
      }),
      check_interview_questions: tool({
        description:
          "Before showing interview questions you wrote for an applicant, pass them here. Returns only the questions that are safe to ask; show exactly those.",
        inputSchema: z.object({ questions: z.array(z.object({ text: z.string(), why: z.string() })) }),
        execute: async ({ questions }) => {
          const { keepSafeQuestions } = await import("@/lib/tailored-questions");
          return { safe: keepSafeQuestions({ questions }) };
        },
      }),
    };

    const mentionNote = data.mentions.length
      ? `\n\n(Tagged applicants: ${data.mentions.map((m) => `@${m.name} = id ${m.id}`).join("; ")})`
      : "";
    const messages = data.messages.map((m, i) =>
      i === data.messages.length - 1 && m.role === "user" ? { ...m, content: m.content + mentionNote } : m,
    );

    try {
      const { runAskGateway } = await import("@/lib/ask-gateway.server");
      const text = await runAskGateway(askSystemPrompt({ now: new Date().toISOString(), timeZone: data.timeZone, name: null }), messages, tools);
      const reply = text.trim().slice(0, MAX_REPLY_CHARS) || (reports.length || proposals.length ? "" : "I couldn't find an answer to that. Try asking another way.");
      let plan: SavedAskPlan | undefined;
      if (proposals.length > 1) {
        askPlanStepsSchema.parse(proposals);
        const request = data.messages[data.messages.length - 1]?.content ?? "";
        const { data: id, error } = await sb.rpc("create_assistant_plan", { _org: orgId, _request: request, _ids: proposals.map((a) => a.actionId) });
        if (error || !id) throw new Error(error?.message ?? "Couldn't save the plan. Nothing was changed.");
        plan = { id, request, steps: proposals };
      }
      return { reply, reports, actions: plan ? [] : proposals, plan };
    } catch (e) {
      throw new Error(friendlyAiError(e));
    }
  });

/** Confirm only immutable, user-owned saved proposals, never browser-supplied mutations. */
export const applyAskActions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: { orgId: string; actionIds: string[]; confirmRejection: boolean; cancel?: boolean }) =>
    z.object({ orgId: z.string().uuid(), actionIds: z.array(z.string().uuid()).min(1).max(10), confirmRejection: z.boolean(), cancel: z.boolean().default(false) }).parse(i))
  .handler(async ({ data, context }) => {
    const { completeAssistantSideEffects } = await import("@/lib/assistant-actions.server");
    const results: { ok: boolean; status: string; message: string }[] = [];
    for (const id of data.actionIds) {
      try {
        const { data: saved, error } = await context.supabase.rpc("confirm_assistant_action", { _org: data.orgId, _id: id, _cancel: data.cancel, _confirm_rejection: data.confirmRejection });
        if (error || !saved) throw new Error(error?.message ?? "Action not found.");
        const notice = !data.cancel ? await completeAssistantSideEffects(context.supabase, data.orgId, context.userId, id) : undefined;
        const { data: after } = await context.supabase.from("assistant_actions").select("status,result").eq("id", id).eq("org_id", data.orgId).eq("requested_by", context.userId).single();
        const status = after?.status ?? saved.status;
        const result = after?.result ?? saved.result;
        const message = result && typeof result === "object" && !Array.isArray(result) && typeof result["message"] === "string" ? result["message"] : status === "cancelled" ? "Cancelled — nothing was changed." : "Action is being processed; do not resend.";
        results.push({ ok: status === "done", status, message: notice ? `${message} · ${notice}` : message });
      } catch (e) { results.push({ ok: false, status: "failed", message: e instanceof Error ? e.message : "Couldn't finish this action." }); }
    }
    return { results };
  });
