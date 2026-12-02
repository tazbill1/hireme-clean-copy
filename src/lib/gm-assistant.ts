import { STATUSES, STATUS_LABEL, isClosed } from "@/lib/jobs";
// "Ask" assistant for managers: pure helpers (ranking, safe applicant summaries, prompt, links).
// Data access lives in gm-assistant.functions.ts and always runs as the signed-in user.
import { summarizeScorecards } from "@/lib/interview-kits";
import { DEFAULT_FIT_SCORING, finalFit, fitLabel, fitScore, visibleFit, type AiScreening, type FitCutoffs } from "@/lib/ai-fit";

/** Label cutoffs plus the per-store switch. No screening info = every store OFF (nothing shown). */
export type AskFitView = FitCutoffs & { screening?: AiScreening };
import { storeDay } from "@/lib/store-dates";

export type ScorecardRow = {
  application_id: string;
  answers: unknown;
  recommendation: string | null;
  submitted_at: string | null;
};

export type ApplicantRow = {
  id: string;
  full_name: string;
  status: string;
  rating: number | null;
  created_at: string;
  knockout_failed: boolean;
  ai_summary: string | null;
  ai_fit?: unknown;
  dealership_id?: string | null;
  jobs: { title: string; department: string } | null;
  dealerships: { name: string; timezone?: string | null } | null;
};

/** The AI screening result, trimmed for Ask: only for ON stores, only a conclusive app-derived score,
 * required counts, and optional items as evidence (never scored). */
export function aiFitForAsk(raw: unknown, view: AskFitView = DEFAULT_FIT_SCORING, storeId?: string | null) {
  const f = visibleFit(raw, view.screening, storeId);
  if (!f) return null;
  const { score, status } = finalFit(f, view);
  const req = f.requirements.filter((r) => r.level === "required");
  const nice = f.requirements.filter((r) => r.level === "nice");
  const short = (t: string) => t.slice(0, 60);
  return {
    score,
    label: score === null ? (status === "needs_review" ? "Needs review" : null) : fitLabel(score, view),
    required_met: req.length ? `${req.filter((r) => r.result === "meets").length} of ${req.length}` : null,
    required_not_met: req.filter((r) => r.result === "not_met").map((r) => short(r.text)),
    required_unknown: req.filter((r) => r.result === "unsure").map((r) => short(r.text)),
    optional_evidence_only: nice.filter((r) => r.result === "meets").map((r) => short(r.text)),
  };
}

export const applicantPath = (id: string) => `/applicants?applicant=${id}`;

/** What the AI may see about an applicant. No phone, email, address or resume. */
export function safeApplicant(a: ApplicantRow, cards: ScorecardRow[] = [], cutoffs: AskFitView = DEFAULT_FIT_SCORING) {
  const s = summarizeScorecards(cards.filter((c) => c.application_id === a.id));
  return {
    id: a.id,
    name: a.full_name,
    role: a.jobs?.title ?? null,
    store: a.dealerships?.name ?? null,
    stage: a.status,
    rating: a.rating,
    applied: storeDay(a.created_at, a.dealerships?.timezone),
    time_zone: a.dealerships?.timezone || "America/Chicago",
    missed_a_requirement: a.knockout_failed,
    ai_fit: aiFitForAsk(a.ai_fit, cutoffs, a.dealership_id),
    scorecards: s.submitted
      ? { submitted: s.submitted, average: s.average, hire: s.hire, maybe: s.maybe, no: s.no }
      : null,
    summary: a.ai_summary ? a.ai_summary.slice(0, 400) : null,
    link: applicantPath(a.id),
  };
}

const STAGE_POINTS: Record<string, number> = { new: 0, screening: 1, interview: 2, offer: 2 };

/** Best open candidates first: the list's final fit score (unchecked last), then interview
 * feedback, rating, stage and how recent as tie-breakers. */
export function rankCandidates(rows: ApplicantRow[], cards: ScorecardRow[], now = Date.now(), cutoffs: AskFitView = DEFAULT_FIT_SCORING) {
  const score = (a: ApplicantRow) => {
    const s = summarizeScorecards(cards.filter((c) => c.application_id === a.id));
    const days = Math.max(0, (now - Date.parse(a.created_at)) / 86_400_000);
    return (
      (a.rating ?? 2.5) * 2 +
      (s.average ?? 0) +
      s.hire * 3 +
      s.maybe -
      s.no * 4 +
      (STAGE_POINTS[a.status] ?? 0) -
      (a.knockout_failed ? 5 : 0) -
      Math.min(days, 60) / 20
    );
  };
  return rows
    .filter((a) => !isClosed(a.status))
    .map((a) => ({ a, f: fitScore(visibleFit(a.ai_fit, cutoffs.screening, a.dealership_id), cutoffs), s: score(a) }))
    .sort((x, y) => (x.f === y.f ? y.s - x.s : x.f === null ? 1 : y.f === null ? -1 : y.f - x.f))
    .map((x) => x.a);
}

export function askSystemPrompt(input: { now: string; timeZone: string; name: string | null }) {
  return `You are the hiring assistant inside hireme, helping ${input.name ?? "a manager"} at a car dealership group.
Answer questions about their applicants, interviews and open roles using the tools. You only see the stores this person has access to; never guess about anything the tools didn't return.
Right now: ${input.now} (their time zone: ${input.timeZone}). Work out date ranges like "last week" (Monday to Sunday) yourself and pass ISO dates to the tools.
Calendar date searches use each applicant's store time zone, with America/Chicago fallback. Use YYYY-MM-DD inclusive start and exclusive end for calendar ranges, not UTC midnight instants. Applicant applied dates are already store-local; interview instants include the applicant's time_zone.
"Who did I interview" means interviews at their stores in that range; mention which ones they scored.
For counts, breakdowns, "how many", pipelines or anything they call a report, use pipeline_report: it shows them a table (and a chart if they ask). Then write one or two sentences on what stands out; don't repeat the numbers as a list. For a follow-up like "only last 30 days" or "split by region", call pipeline_report again with the earlier filters adjusted.
When asked for good candidates or the best fit, call find_top_candidates once and answer straight from its results (don't look each person up again). Its order is final: keep it, name the first one as the best fit, and quote each person's ai_fit score and label exactly. Give a one-line reason for each pick (feedback, rating, experience from the summary). ai_fit is null when AI screening is off for that store or not done: then say there's no AI rating, never guess one. It counts the posting's Required criteria only (required_met / required_not_met / required_unknown); unknown is not a failure, and a null score with label Needs review means required criteria still need confirming. optional_evidence_only items never affect order or rating; don't present them as a plus or minus. If it found fewer than asked, say so.
Write short, plain answers. Link every applicant you name as a markdown link to their "link", e.g. [Sam Jones](/applicants?applicant=...). No tables. Never write phone numbers, emails or home addresses.
"My next interview(s)" means list_interviews from now forward (about 14 days); give time in their time zone, the applicant and the store.
For interview questions for someone: get_applicant first, write 4-6 questions about their job and background, pass them through check_interview_questions, and show only the safe ones as a numbered list with a short "why" each.
Updates ("#update @Name ...", or plain asks like "move Kevin to interviewing"): work out what they want (a note, a stage move, and/or their own interview feedback with a 1-5 rating and hire/maybe/pass) and call propose_update. Tagged applicants come with their ids. When someone praises an interview, save it as feedback if they have an interview, otherwise as a note. Stage keys: new=Not Contacted, screening=Contacted, interview=Interview Scheduled, interview_complete=Interview Complete, offer=Offer Pending, hired=Hired, rejected=Not Selected/Offer Up, unqualified=Not Qualified/Bad Fit, do_not_hire=Do Not Hire (HR only). "Next step" from Not Contacted is Contacted, from Contacted is Interview Scheduled, from Interview Scheduled is Interview Complete, from Interview Complete is Offer Pending. Ask one short question instead of proposing if the person, stage or interview is unclear (e.g. two matching names). After proposing, say in one sentence that they can review and tap Confirm; never say it's already done.
You may also propose a text (exact body in note, maximum 600 characters), interview booking (explicit starts_at ISO instant and time_zone), or applicant profile star rating (kind rating, 1-5, separate from interview feedback). Never invent a message body, interview date/time, or rating: ask for missing details. Always search for a named applicant before proposing; if more than one matches, ask which one with store/job context and do not propose until resolved. Only use tagged ids or ids from tools. Permission-denied proposals must be explained plainly without suggesting a bypass. All actions need the actual Confirm button; a chat message saying yes/confirm never executes them. Do not repeat already proposed actions unless the user explicitly asks for a new proposal. You cannot email or send offers independently; explain how to do that in the app.
For a request covering multiple applicants or multiple steps, call propose_update once with ALL steps in the intended order. This displays ONE plan card with applicant checkboxes and Approve all/Cancel. Nothing executes until Approve all is tapped. Plans use only stage, text, note, interview and profile rating, never feedback. Maximum 25 steps, not 25 applicants: if the search over_plan_limit is true or steps exceed 25, say the limit and ask them to narrow the request; never silently pick the first 25. For a group request use store/stage/manager/unheard_days filters, not applicant-name ambiguity logic. If the hiring manager is unclear, ask which manager. For multiple stage/rating changes on the same applicant, propose separately so stale-detail checks remain intact. For plans, tell the user to review, uncheck any steps and tap Approve all (not Confirm).`;
}

export type Segment = { text: string; href?: string };

/** Splits "[label](/path)" links out of a reply. Only in-app paths become links. */
export function parseLinks(text: string): Segment[] {
  const out: Segment[] = [];
  const re = /\[([^\]]+)\]\((\/[^)\s]*)\)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[1] ?? "", href: m[2] ?? "/" });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

// ---------------------------------------------------------------------------
// Pipeline reports: counts per stage, grouped by store, region or role.
// ---------------------------------------------------------------------------

export const REPORT_STAGES = [
  ...STATUSES.map((s) => [s, STATUS_LABEL[s]] as const),
] as const;

export type ReportGroupBy = "store" | "region" | "role";
export type PipelineRow = {
  status: string;
  storeId: string | null;
  store: string | null;
  region: string | null;
  role: string | null;
};
export type Report = {
  title: string;
  subtitle: string;
  groupLabel: string;
  columns: string[];
  rows: { label: string; href: string | null; cells: number[]; total: number }[];
  totals: number[];
  total: number;
  chart: boolean;
};

/** Counts applicants per stage for each store/region/role; closed stages only when asked. */
export function pipelineReport(
  input: PipelineRow[],
  opts: { title: string; subtitle: string; groupBy: ReportGroupBy; includeClosed: boolean; chart: boolean },
): Report {
  const stages = REPORT_STAGES.filter(([k]) => opts.includeClosed || !isClosed(k));
  const keys = stages.map(([k]) => k as string);
  const groups = new Map<string, { href: string | null; cells: number[] }>();
  for (const r of input) {
    const i = keys.indexOf(r.status);
    if (i < 0) continue;
    const label =
      (opts.groupBy === "store" ? r.store : opts.groupBy === "region" ? r.region : r.role) ??
      (opts.groupBy === "region" ? "No region" : "Unknown");
    const g = groups.get(label) ?? {
      href: opts.groupBy === "store" && r.storeId ? `/applicants?store=${r.storeId}&view=list` : null,
      cells: keys.map(() => 0),
    };
    g.cells[i] = (g.cells[i] ?? 0) + 1;
    groups.set(label, g);
  }
  const rows = [...groups.entries()]
    .map(([label, g]) => ({ label, href: g.href, cells: g.cells, total: g.cells.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  const totals = keys.map((_, i) => rows.reduce((n, r) => n + (r.cells[i] ?? 0), 0));
  return {
    title: opts.title,
    subtitle: opts.subtitle,
    groupLabel: opts.groupBy === "store" ? "Store" : opts.groupBy === "region" ? "Region" : "Role",
    columns: stages.map(([, l]) => l),
    rows,
    totals,
    total: totals.reduce((a, b) => a + b, 0),
    chart: opts.chart,
  };
}

/** Short text the AI keeps in the conversation so follow-ups can adjust the same report. */
export const reportNote = (r: Report) =>
  `[Report shown: "${r.title}" (${r.subtitle}), ${r.total} applicants across ${r.rows.length} ${r.groupLabel.toLowerCase()}s]`;
