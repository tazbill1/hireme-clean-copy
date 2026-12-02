/**
 * Applicant routing on the server: alerting the recruiter when someone applies (recruiter-first),
 * handing applicants to the hiring manager (button or automatic), and the scheduled hand-off run.
 * Rules live in routing.ts (pure, tested). Never throws into applying or the cron.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { chunk, fetchAll } from "@/lib/fetch-all";
import { isOn, parseAutomations } from "@/lib/automations";
import { humanOwnsTexts, readyForManager } from "@/lib/texting-lifecycle";
import {
  anyRecruiterFirst,
  dueAutoHandoff,
  HANDOFF_KIND,
  handoffAlert,
  handoffDays,
  handoffEvent,
  handoffText,
  HELD_STAGES,
  isHeld,
  routingFrom,
  screenFirstAlert,
  type Routing,
  type RoutingApp,
} from "@/lib/routing";

type DB = SupabaseClient<Database>;
const DAY = 24 * 3600e3;
/** Recruiter-first only looks back this far, so a missing start time can't sweep up old applicants. */
const LOOKBACK_DAYS = 60;

export async function loadRouting(admin: DB, orgId: string): Promise<Routing> {
  const { data } = await admin.from("messaging_settings").select("automations").eq("org_id", orgId).maybeSingle();
  return routingFrom(data?.automations);
}

/** Applications (of those given) that already have a hand-off on their timeline. */
export async function handedOffIds(admin: DB, ids: string[]) {
  const out = new Set<string>();
  for (const part of chunk(ids)) {
    const { data } = await admin.from("application_events").select("application_id").in("application_id", part).eq("kind", HANDOFF_KIND);
    for (const e of data ?? []) out.add(e.application_id);
  }
  return out;
}

/** Which of these applicants are still with the recruiter. */
export async function heldIds(admin: DB, apps: (RoutingApp & { id: string; org_id: string })[], routingOf: (orgId: string) => Promise<Routing>) {
  const candidates: typeof apps = [];
  const routes = new Map<string, Routing>();
  for (const a of apps) {
    if (!routes.has(a.org_id)) routes.set(a.org_id, await routingOf(a.org_id));
    if (isHeld(routes.get(a.org_id)!, a, [])) candidates.push(a);
  }
  const done = await handedOffIds(admin, candidates.map((a) => a.id));
  return new Set(candidates.filter((a) => !done.has(a.id)).map((a) => a.id));
}

/** Someone applied and their recruiter screens first: tell the recruiter in hireme. */
export async function alertRecruiterOnApply(admin: DB, applicationId: string) {
  try {
    const { data: app } = await admin.from("applications")
      .select("id, org_id, job_id, dealership_id, full_name, status, created_at, assigned_recruiter")
      .eq("id", applicationId).maybeSingle();
    if (!app) return 0;
    const routing = await loadRouting(admin, app.org_id);
    if (!isHeld(routing, app, [])) return 0;
    const [{ data: job }, { data: store }] = await Promise.all([
      admin.from("jobs").select("title").eq("id", app.job_id).maybeSingle(),
      admin.from("dealerships").select("name").eq("id", app.dealership_id).maybeSingle(),
    ]);
    let to = app.assigned_recruiter ? [app.assigned_recruiter] : [];
    if (!to.length) {
      const { data: hr } = await admin.from("org_members").select("user_id").eq("org_id", app.org_id).eq("role", "recruiter");
      to = (hr ?? []).map((m) => m.user_id);
    }
    const allowed: string[] = [];
    for (const uid of to) {
      const { data: ok } = await admin.rpc("can_access_application", { _app: app.id, _uid: uid });
      if (ok) allowed.push(uid);
    }
    if (!allowed.length) return 0;
    const message = screenFirstAlert(app.full_name, job?.title ?? "", store?.name ?? "");
    await admin.from("notifications").insert(allowed.map((uid) => ({
      org_id: app.org_id, store_id: app.dealership_id, recipient_id: uid, application_id: app.id, type: "screen_first", message,
    })));
    return allowed.length;
  } catch (e) {
    console.error("recruiter-first alert failed", e instanceof Error ? e.message : "Unknown error");
    return 0;
  }
}

/**
 * Send an applicant to their job's hiring manager: timeline line, then an in-app alert, email
 * and text to the manager. If they're already screened by the assistant, the text is the usual
 * "reply 1 to interview or 2 to pass" summary; otherwise a short text with a link (no personal
 * info by text). Does nothing if they were already handed off.
 */
export async function handoffToManager(
  admin: DB,
  applicationId: string,
  opts: { actorId?: string | null; autoDays?: number | undefined },
) {
  const notified = { inApp: false, email: false, text: false };
  const { data: app } = await admin.from("applications")
    .select("id, org_id, job_id, dealership_id, full_name, status, profile, ai_paused_at, needs_attention")
    .eq("id", applicationId).maybeSingle();
  if (!app) throw new Error("Applicant not found.");
  const { data: prior } = await admin.from("application_events").select("id").eq("application_id", app.id).eq("kind", HANDOFF_KIND).limit(1);
  if (prior?.length) return { already: true, manager: null as string | null, notified };
  const [{ data: job }, { data: store }] = await Promise.all([
    admin.from("jobs").select("title, hiring_manager, hiring_manager_user_id").eq("id", app.job_id).maybeSingle(),
    admin.from("dealerships").select("name").eq("id", app.dealership_id).maybeSingle(),
  ]);
  const manager = (job?.hiring_manager_user_id && job.hiring_manager?.trim()) || null;
  const { error } = await admin.from("application_events").insert({
    org_id: app.org_id, application_id: app.id, kind: HANDOFF_KIND, actor_id: opts.actorId ?? null,
    message: handoffEvent({ autoDays: opts.autoDays, manager }),
  });
  if (error) throw new Error("Couldn't send them to the hiring manager. Please try again.");

  try {
    const to = job?.hiring_manager_user_id;
    const title = job?.title ?? "";
    const storeName = store?.name ?? "";
    const { appBaseUrl } = await import("@/lib/email/provider.server");
    const link = `${appBaseUrl()}/applicants?applicant=${app.id}`;
    const { data: canSee } = to ? await admin.rpc("can_access_application", { _app: app.id, _uid: to }) : { data: false };
    if (to && canSee && to !== opts.actorId) {
      const message = handoffAlert(app.full_name, title, storeName);
      const { error: alertError } = await admin.from("notifications").insert({
        org_id: app.org_id, store_id: app.dealership_id, recipient_id: to, application_id: app.id, type: "handoff", message,
      });
      notified.inApp = !alertError;
      const { data: member } = await admin.from("org_members").select("email").eq("org_id", app.org_id).eq("user_id", to).maybeSingle();
      if (member?.email) {
        const [{ loadEmailSettings }, { sendStaffEmail }, { data: org }] = await Promise.all([
          import("@/lib/email/outbox.server"), import("@/lib/weekly-summary.server"),
          admin.from("organizations").select("name").eq("id", app.org_id).maybeSingle(),
        ]);
        const out = await sendStaffEmail(admin, await loadEmailSettings(admin, app.org_id), {
          orgId: app.org_id, to: member.email, subject: message, footerName: org?.name ?? storeName, appUrl: appBaseUrl(),
          body: `${message}\n\nOpen the applicant: ${link}`, key: `handoff-${app.id}-${to}`,
        });
        notified.email = out.status === "sent" || out.status === "simulated";
      }
    }
    // Text: the normal summary if they're screened and waiting on a decision, else a link-only text.
    const { data: settings } = await admin.from("messaging_settings").select("automations").eq("org_id", app.org_id).maybeSingle();
    const summaryOn = isOn(parseAutomations(settings?.automations), "summary");
    if (app.status === "screening" && summaryOn && !humanOwnsTexts(app) && readyForManager(app.profile)) {
      const { promptManager } = await import("@/lib/workflows/run.server");
      const r = await promptManager(admin, app.id);
      notified.text = r.summaries > 0;
    } else if (to && canSee) {
      const { data: member } = await admin.from("org_members").select("phone").eq("org_id", app.org_id).eq("user_id", to).maybeSingle();
      const { toE164 } = await import("@/lib/messaging/core");
      const phone = toE164(member?.phone);
      if (phone) {
        const { queueText, deliverDue } = await import("@/lib/messaging/outbox.server");
        const row = await queueText(admin, { applicationId: app.id, party: "manager", purpose: "manager_handoff", to: phone, body: handoffText(title, storeName, link) });
        if (row.status === "queued" && row.scheduled_for && Date.parse(row.scheduled_for) <= Date.now()) await deliverDue(admin, { ids: [row.id] });
        notified.text = row.status !== "blocked" && row.status !== "failed";
      }
    }
  } catch (e) {
    console.error("Hand-off alert failed", e instanceof Error ? e.message : "Unknown error");
  }
  return { already: false, manager, notified };
}

/** Scheduled: send applicants on when the recruiter hasn't acted within the group's hand-off days. */
export async function runAutoHandoffs(admin: DB, now = Date.now()) {
  const result = { checked: 0, handedOff: 0, errors: 0 };
  const { data: rows } = await admin.from("messaging_settings").select("org_id, automations");
  const orgs = (rows ?? [])
    .map((s) => ({ orgId: s.org_id, routing: routingFrom(s.automations) }))
    .filter((o) => anyRecruiterFirst(o.routing) && handoffDays(o.routing) > 0);
  for (const { orgId, routing } of orgs) {
    try {
      const from = new Date(now - LOOKBACK_DAYS * DAY).toISOString();
      const apps = await fetchAll<RoutingApp & { id: string }>((f, t) =>
        admin.from("applications")
          .select("id, status, created_at, dealership_id, job_id")
          .eq("org_id", orgId)
          .in("status", [...HELD_STAGES])
          .gte("created_at", from)
          .order("created_at")
          .range(f, t),
      );
      const held = apps.filter((a) => isHeld(routing, a, []));
      result.checked += held.length;
      if (!held.length) continue;
      const done = await handedOffIds(admin, held.map((a) => a.id));
      const tz = new Map<string, string | null>();
      for (const part of chunk([...new Set(held.map((a) => a.dealership_id))])) {
        const { data } = await admin.from("dealerships").select("id, timezone").in("id", part);
        for (const d of data ?? []) tz.set(d.id, d.timezone);
      }
      for (const a of held) {
        if (done.has(a.id)) continue;
        if (!dueAutoHandoff(routing, a, [], now, tz.get(a.dealership_id) ?? null)) continue;
        try {
          const r = await handoffToManager(admin, a.id, { autoDays: handoffDays(routing) });
          if (!r.already) result.handedOff++;
        } catch (e) {
          result.errors++;
          console.error("auto hand-off failed", e instanceof Error ? e.message : "Unknown error");
        }
      }
    } catch (e) {
      result.errors++;
      console.error("auto hand-off run failed", e instanceof Error ? e.message : "Unknown error");
    }
  }
  return result;
}
