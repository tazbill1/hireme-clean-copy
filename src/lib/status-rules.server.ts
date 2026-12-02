/**
 * Applies the group's status rules (status-rules.ts) from the scheduled job. Each move
 * is logged to the timeline like any other stage change. The applicant is only emailed
 * when the rule says so (off by default), through emailApplicant. Safe to run
 * repeatedly: a moved applicant no longer matches the rule that moved them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { chunk, fetchAll } from "@/lib/fetch-all";
import type { AppStatus } from "@/lib/jobs";
import { STATUS_EVENT_KIND, statusEventRows, statusFromEventMessage } from "@/lib/status-log";
import {
  dueRule,
  isNudge,
  NUDGE_KIND_PREFIX,
  nudgedSince,
  nudgeKind,
  ruleAction,
  ruleEventMessage,
  stageSince,
  statusRulesSchema,
  type RuleMsg,
  type StatusRule,
} from "@/lib/status-rules";

type DB = SupabaseClient<Database>;

type App = {
  id: string;
  org_id: string;
  full_name: string;
  status: string;
  created_at: string;
  knockout_failed: boolean | null;
  job_id: string;
  dealership_id: string;
};
export type PlannedMove = { app: App; rule: StatusRule };

/** The rules saved for a group (an unreadable list counts as none). */
export function rulesFrom(automations: unknown): StatusRule[] {
  const raw = (automations as { statusRules?: unknown } | null)?.statusRules;
  const r = statusRulesSchema.safeParse(raw ?? []);
  return r.success ? r.data : [];
}

/** Who each rule would move right now. `ignoreEnabledAt` is for previews of rules not yet on. */
export async function planMoves(
  admin: DB,
  input: { orgId: string; rules: StatusRule[]; now: number; ignoreEnabledAt?: boolean },
): Promise<PlannedMove[]> {
  const rules = input.rules.filter((r) => r.enabled || input.ignoreEnabledAt);
  if (!rules.length) return [];
  const stages = [...new Set(rules.flatMap((r) => r.from))];
  const apps = await fetchAll<App>((f, t) =>
    admin
      .from("applications")
      .select("id, org_id, full_name, status, created_at, knockout_failed, job_id, dealership_id")
      .eq("org_id", input.orgId)
      .in("status", stages as AppStatus[])
      .order("created_at")
      .range(f, t),
  );
  if (!apps.length) return [];
  const ids = apps.map((a) => a.id);
  const events = new Map<string, { created_at: string; to: string | null }[]>();
  const msgs = new Map<string, RuleMsg[]>();
  const needMsgs = rules.some((r) => r.trigger === "no_reply");
  const needNudges = rules.some(isNudge);
  const nudges = new Map<string, { kind: string; created_at: string }[]>();
  for (const part of chunk(ids)) {
    const ev = await fetchAll<{ application_id: string; created_at: string; message: string }>(
      (f, t) =>
        admin
          .from("application_events")
          .select("application_id, created_at, message")
          .eq("kind", STATUS_EVENT_KIND)
          .in("application_id", part)
          .range(f, t),
    );
    for (const e of ev)
      events.set(e.application_id, [
        ...(events.get(e.application_id) ?? []),
        { created_at: e.created_at, to: statusFromEventMessage(e.message) },
      ]);
    if (needNudges) {
      const ns = await fetchAll<{ application_id: string; kind: string; created_at: string }>((f, t) =>
        admin
          .from("application_events")
          .select("application_id, kind, created_at")
          .like("kind", `${NUDGE_KIND_PREFIX}%`)
          .in("application_id", part)
          .range(f, t),
      );
      for (const n of ns) nudges.set(n.application_id, [...(nudges.get(n.application_id) ?? []), n]);
    }
    if (!needMsgs) continue;
    const ms = await fetchAll<RuleMsg & { application_id: string }>((f, t) =>
      admin
        .from("messages")
        .select("application_id, party, direction, status, created_at, channel")
        .eq("party", "candidate")
        .in("application_id", part)
        .range(f, t),
    );
    for (const m of ms) msgs.set(m.application_id, [...(msgs.get(m.application_id) ?? []), m]);
  }
  const out: PlannedMove[] = [];
  for (const app of apps) {
    const since = stageSince(app, events.get(app.id) ?? []);
    const rule = dueRule(rules, {
      app,
      stageSince: since,
      nudged: nudgedSince(nudges.get(app.id) ?? [], since),
      messages: msgs.get(app.id) ?? [],
      now: input.now,
      ignoreEnabledAt: input.ignoreEnabledAt,
    });
    if (rule) out.push({ app, rule });
  }
  return out;
}

/** Scheduled: apply every group's switched-on status rules. Never throws. */
export async function runStatusRules(admin: DB, opts: { now?: number } = {}) {
  const now = opts.now ?? Date.now();
  const result = { moved: 0, emailed: 0, nudged: 0, errors: 0 };
  let settings: { org_id: string; automations: unknown }[] = [];
  try {
    settings = await fetchAll((f, t) =>
      admin.from("messaging_settings").select("org_id, automations").range(f, t),
    );
  } catch (e) {
    console.error("status rules: settings failed", e);
    result.errors++;
    return result;
  }
  for (const s of settings) {
    const rules = rulesFrom(s.automations).filter((r) => r.enabled);
    if (!rules.length) continue;
    try {
      for (const move of await planMoves(admin, { orgId: s.org_id, rules, now })) {
        try {
          if (isNudge(move.rule)) {
            if (await sendNudge(admin, move)) result.nudged++;
            continue;
          }
          if (!(await applyMove(admin, move))) continue;
          result.moved++;
          if (move.rule.emailApplicant && (await emailFor(admin, move))) result.emailed++;
        } catch (e) {
          result.errors++;
          console.error("status rule move failed", move.app.id, e);
        }
      }
    } catch (e) {
      result.errors++;
      console.error("status rules failed for group", s.org_id, e);
    }
  }
  return result;
}

async function applyMove(admin: DB, { app, rule }: PlannedMove) {
  // Only move them if nobody changed the stage since we looked.
  const { data, error } = await admin
    .from("applications")
    .update({ status: rule.to })
    .eq("id", app.id)
    .eq("status", app.status as AppStatus)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) return false;
  await admin.from("application_events").insert([
    ...statusEventRows(app.org_id, [app.id], rule.to),
    {
      org_id: app.org_id,
      application_id: app.id,
      kind: "automation",
      message: ruleEventMessage(rule),
    },
  ]);
  return true;
}

async function emailFor(admin: DB, { app, rule }: PlannedMove) {
  const { emailApplicant } = await import("@/lib/email/applicant.server");
  const row = await emailApplicant(
    admin,
    app.id,
    rule.to === "interview"
      ? { kind: "interview", startsAt: null }
      : { kind: "status", status: rule.to },
  );
  return !!row;
}


/** People a nudge goes to: the job's hiring manager, or the applicant's recruiter (else all HR). Only people who can see the applicant. */
async function nudgeRecipients(admin: DB, app: App, rule: StatusRule, manager: string | null) {
  let to: string[] = [];
  if (ruleAction(rule) === "remind_manager") to = manager ? [manager] : [];
  else {
    const { data: owner } = await admin.from("applications").select("assigned_recruiter").eq("id", app.id).maybeSingle();
    to = owner?.assigned_recruiter ? [owner.assigned_recruiter] : [];
    if (!to.length) {
      const { data: hr } = await admin.from("org_members").select("user_id").eq("org_id", app.org_id).in("role", ["recruiter", "group_admin"]);
      to = (hr ?? []).map((m) => m.user_id);
    }
  }
  const allowed: string[] = [];
  for (const uid of [...new Set(to)]) {
    const { data: ok } = await admin.rpc("can_access_application", { _app: app.id, _uid: uid });
    if (ok) allowed.push(uid);
  }
  return allowed;
}

/**
 * Leave the applicant where they are and nudge a person: timeline line first (that's what
 * stops a repeat), then an in-app alert and email; the hiring manager also gets a text with
 * a link and no applicant details. Returns false if nobody could be nudged.
 */
async function sendNudge(admin: DB, { app, rule }: PlannedMove) {
  const { nudgeAlert, nudgeEventMessage, nudgeText } = await import("@/lib/status-rules");
  const { STATUS_LABEL } = await import("@/lib/jobs");
  const [{ data: job }, { data: store }] = await Promise.all([
    admin.from("jobs").select("title, hiring_manager_user_id").eq("id", app.job_id).maybeSingle(),
    admin.from("dealerships").select("name").eq("id", app.dealership_id).maybeSingle(),
  ]);
  const { data: ev, error } = await admin.from("application_events").insert({
    org_id: app.org_id, application_id: app.id, kind: nudgeKind(rule.id), message: nudgeEventMessage(rule),
  }).select("id").single();
  if (error) throw new Error(error.message);
  const to = await nudgeRecipients(admin, app, rule, job?.hiring_manager_user_id ?? null);
  if (!to.length) return false;
  const title = job?.title ?? "";
  const storeName = store?.name ?? "";
  const message = nudgeAlert(rule, app.full_name, title, storeName, STATUS_LABEL[app.status as AppStatus] ?? app.status);
  await admin.from("notifications").insert(to.map((uid) => ({
    org_id: app.org_id, store_id: app.dealership_id, recipient_id: uid, application_id: app.id, type: "rule_reminder", message,
  })));
  try {
    const { appBaseUrl } = await import("@/lib/email/provider.server");
    const link = `${appBaseUrl()}/applicants?applicant=${app.id}`;
    const { data: members } = await admin.from("org_members").select("user_id, email, phone").eq("org_id", app.org_id).in("user_id", to);
    const [{ loadEmailSettings }, { sendStaffEmail }, { data: org }] = await Promise.all([
      import("@/lib/email/outbox.server"), import("@/lib/weekly-summary.server"),
      admin.from("organizations").select("name").eq("id", app.org_id).maybeSingle(),
    ]);
    const settings = await loadEmailSettings(admin, app.org_id);
    for (const m of members ?? []) {
      if (m.email)
        await sendStaffEmail(admin, settings, {
          orgId: app.org_id, to: m.email, subject: message, footerName: org?.name ?? storeName, appUrl: appBaseUrl(),
          body: `${message}\n\nOpen the applicant: ${link}`, key: `rule-${ev.id}-${m.user_id}`,
        });
      if (ruleAction(rule) !== "remind_manager") continue;
      const { toE164 } = await import("@/lib/messaging/core");
      const phone = toE164(m.phone);
      if (!phone) continue;
      const { queueText, deliverDue } = await import("@/lib/messaging/outbox.server");
      const row = await queueText(admin, { applicationId: app.id, party: "manager", purpose: "manager_rule_reminder", to: phone, body: nudgeText(title, storeName, link) });
      if (row.status === "queued" && row.scheduled_for && Date.parse(row.scheduled_for) <= Date.now()) await deliverDue(admin, { ids: [row.id] });
    }
  } catch (e) {
    console.error("status rule nudge delivery failed", app.id, e instanceof Error ? e.message : "Unknown error");
  }
  return true;
}
