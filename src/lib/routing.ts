/**
 * Applicant routing: who sees a new applicant first, and when they move on. HR sets this on
 * Settings > Applicant routing; it's saved in messaging_settings.automations.routing, so no
 * schema change is needed. Pure functions, tested.
 *
 * "Who screens first":
 * - manager (default, how hireme has always worked): the job's hiring manager gets the
 *   applicant right away.
 * - recruiter: the recruiter screens first. The hiring manager can still open the applicant
 *   but isn't texted or put on their to-do list until the recruiter presses "Send to hiring
 *   manager", the applicant moves past Contacted, or the recruiter hasn't acted within the
 *   hand-off days (then hireme sends them over on its own).
 *
 * The group picks a default; a store or a single job can override it. Turning recruiter-first
 * on only affects people who apply after that, so nobody already with a manager is pulled back.
 */
import { z } from "zod";
import { businessDaysSince, DEFAULT_TZ, ESCALATION_BUSINESS_DAYS } from "@/lib/escalation";

export const SCREEN_MODES = {
  manager: {
    label: "Hiring manager first",
    help: "New applicants go straight to the job's hiring manager.",
  },
  recruiter: {
    label: "Recruiter screens first",
    help: "The recruiter screens new applicants, then sends them to the hiring manager.",
  },
} as const;
export type ScreenMode = keyof typeof SCREEN_MODES;
export const SCREEN_MODE_KEYS = Object.keys(SCREEN_MODES) as ScreenMode[];

export const WANTS_PERSON_MODES = {
  store: {
    label: "Store managers",
    help: "The job's hiring manager and the store's managers. If the store has none, HR.",
  },
  recruiter: {
    label: "Recruiter / HR",
    help: "The applicant's recruiter, or HR covering the store.",
  },
  both: {
    label: "Both",
    help: "Store managers and the recruiter both get the alert.",
  },
} as const;
export type WantsPersonMode = keyof typeof WANTS_PERSON_MODES;
export const WANTS_PERSON_KEYS = Object.keys(WANTS_PERSON_MODES) as WantsPersonMode[];

/** Timeline event kind that marks "sent to the hiring manager". */
export const HANDOFF_KIND = "handoff";
/** Stages where an applicant can still be with the recruiter. Later stages always mean a manager has them. */
export const HELD_STAGES = ["new", "screening"] as const;

export const DEFAULT_HANDOFF_DAYS = 2;
export const MAX_HANDOFF_DAYS = 10;
export const MAX_OPEN_POOL_DAYS = 15;

const modeSetting = z.object({
  mode: z.enum(["manager", "recruiter"]),
  /** Set by the server when recruiter-first is turned on; only later applicants are held. */
  since: z.string().optional(),
});
export type ModeSetting = z.infer<typeof modeSetting>;

export const routingSchema = z.object({
  screenFirst: modeSetting.optional(),
  /** Store id -> override. Missing = use the group default. */
  stores: z.record(z.string(), modeSetting).optional(),
  /** Job id -> override. Missing = use the store's setting. */
  jobs: z.record(z.string(), modeSetting).optional(),
  /** Business days the recruiter has before hireme sends the applicant on. 0 = never. */
  handoffDays: z.number().int().min(0).max(MAX_HANDOFF_DAYS).optional(),
  /** Business days untouched before an applicant opens up to other stores. */
  openPoolDays: z.number().int().min(1).max(MAX_OPEN_POOL_DAYS).optional(),
  /** Who gets the "wants to talk with a person" alert. */
  wantsPerson: z.enum(["store", "recruiter", "both"]).optional(),
});
export type Routing = z.infer<typeof routingSchema>;

/** Routing from a stored automations object; anything broken falls back to the defaults. */
export function routingFrom(automations: unknown): Routing {
  const raw = automations && typeof automations === "object" ? (automations as Record<string, unknown>)["routing"] : undefined;
  const r = routingSchema.safeParse(raw ?? {});
  return r.success ? r.data : {};
}

export const handoffDays = (r: Routing) => r.handoffDays ?? DEFAULT_HANDOFF_DAYS;
export const openPoolDays = (r: Routing) => r.openPoolDays ?? ESCALATION_BUSINESS_DAYS;
export const wantsPersonMode = (r: Routing): WantsPersonMode => r.wantsPerson ?? "store";

/** Which setting applies to an applicant: the job's, else the store's, else the group's. */
export function screenFirstFor(r: Routing, at: { storeId: string; jobId: string | null }): ModeSetting & { from: "job" | "store" | "group" } {
  const job = at.jobId ? r.jobs?.[at.jobId] : undefined;
  if (job) return { ...job, from: "job" };
  const store = r.stores?.[at.storeId];
  if (store) return { ...store, from: "store" };
  return { ...(r.screenFirst ?? { mode: "manager" }), from: "group" };
}

/** True when anyone in the group could be held with a recruiter (skip work otherwise). */
export function anyRecruiterFirst(r: Routing) {
  return r.screenFirst?.mode === "recruiter" ||
    Object.values(r.stores ?? {}).some((s) => s.mode === "recruiter") ||
    Object.values(r.jobs ?? {}).some((s) => s.mode === "recruiter");
}

export type RoutingApp = { status: string; created_at: string; dealership_id: string; job_id: string | null };
export type RoutingEvent = { kind: string };

/**
 * Still with the recruiter: recruiter-first applies to them, they applied after it was turned
 * on, they're still New or Contacted, and nobody has sent them to the hiring manager yet.
 */
export function isHeld(r: Routing, app: RoutingApp, events: RoutingEvent[]) {
  if (!(HELD_STAGES as readonly string[]).includes(app.status)) return false;
  const s = screenFirstFor(r, { storeId: app.dealership_id, jobId: app.job_id });
  if (s.mode !== "recruiter") return false;
  if (s.since && Date.parse(app.created_at) < Date.parse(s.since)) return false;
  return !events.some((e) => e.kind === HANDOFF_KIND);
}

/** Held, and the recruiter's hand-off days have passed (counted in the store's time zone). */
export function dueAutoHandoff(r: Routing, app: RoutingApp, events: RoutingEvent[], now: number, tz: string | null = DEFAULT_TZ) {
  const days = handoffDays(r);
  if (days <= 0 || !isHeld(r, app, events)) return false;
  return businessDaysSince(Date.parse(app.created_at), now, tz) >= days;
}

/**
 * Keeps each recruiter-first "since" time: stamped when it's turned on, kept while it stays on,
 * dropped for hiring-manager-first. Overrides with no mode are removed.
 */
export function stampRouting(next: Routing, saved: Routing, nowIso: string): Routing {
  const stamp = (n: ModeSetting | undefined, s: ModeSetting | undefined): ModeSetting | undefined => {
    if (!n) return undefined;
    if (n.mode !== "recruiter") return { mode: n.mode };
    return { mode: "recruiter", since: s?.mode === "recruiter" && s.since ? s.since : nowIso };
  };
  const map = (n: Record<string, ModeSetting> | undefined, s: Record<string, ModeSetting> | undefined) => {
    const out: Record<string, ModeSetting> = {};
    for (const [id, v] of Object.entries(n ?? {})) {
      const st = stamp(v, s?.[id]);
      if (st) out[id] = st;
    }
    return out;
  };
  const out: Routing = { ...next, stores: map(next.stores, saved.stores), jobs: map(next.jobs, saved.jobs) };
  const group = stamp(next.screenFirst, saved.screenFirst);
  if (group) out.screenFirst = group;
  else delete out.screenFirst;
  return out;
}

const dayWord = (n: number) => `${n} business day${n === 1 ? "" : "s"}`;

/** Timeline line for a hand-off. */
export function handoffEvent(a: { by?: string | null; autoDays?: number | undefined; manager?: string | null }) {
  const to = a.manager?.trim() ? a.manager.trim() : "the hiring manager";
  if (a.autoDays) return `Recruiter didn't act within ${dayWord(a.autoDays)}, so hireme sent them to ${to}.`;
  return `Sent to ${to}${a.by?.trim() ? ` by ${a.by.trim()}` : ""}.`;
}

/** In-app alert / email subject for the hiring manager. */
export const handoffAlert = (applicant: string, job: string, store: string) =>
  `${applicant.trim() || "An applicant"} is ready for you: ${job.trim() || "an open role"}${store.trim() ? ` at ${store.trim()}` : ""}.`;

/** In-app alert for the recruiter when someone applies and they screen first. */
export const screenFirstAlert = (applicant: string, job: string, store: string) =>
  `New applicant for you to screen: ${applicant.trim() || "An applicant"}, ${job.trim() || "an open role"}${store.trim() ? ` at ${store.trim()}` : ""}.`;

/** Manager text: no applicant name or contact details, just a link into hireme. */
export const handoffText = (job: string, store: string, link: string) =>
  `hireme by WerkandMe: An applicant for ${job.trim() || "an opening"} at ${store.trim() || "your store"} is ready for you. ${link}`;
