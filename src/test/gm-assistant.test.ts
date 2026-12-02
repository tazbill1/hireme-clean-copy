import { describe, expect, it } from "vitest";
import { parseLinks, pipelineReport, rankCandidates, reportNote, safeApplicant, type ApplicantRow } from "@/lib/gm-assistant";

const NOW = Date.parse("2026-10-28T12:00:00Z");
const app = (id: string, over: Partial<ApplicantRow> = {}): ApplicantRow => ({
  id,
  full_name: `Person ${id}`,
  status: "new",
  rating: 3,
  created_at: "2026-10-20T12:00:00Z",
  knockout_failed: false,
  ai_summary: null,
  jobs: { title: "Service Advisor", department: "Service" },
  dealerships: { name: "Lansing Ford" },
  ...over,
});
const card = (application_id: string, recommendation: string) => ({
  application_id,
  answers: {},
  recommendation,
  submitted_at: "2026-10-25T12:00:00Z",
});

it("Ask exposes store-local applicant dates with America/Chicago fallback", () => {
  const created_at = "2026-11-23T05:30:00Z";
  expect(safeApplicant(app("a", { created_at, dealerships: { name: "Central", timezone: "America/Chicago" } })).applied).toBe("2026-11-22");
  expect(safeApplicant(app("b", { created_at, dealerships: { name: "Eastern", timezone: "America/New_York" } })).applied).toBe("2026-11-23");
  expect(safeApplicant(app("c", { created_at })).applied).toBe("2026-11-22");
});

describe("rankCandidates", () => {
  it("puts interview feedback and rating first and drops closed applicants", () => {
    const rows = [
      app("a", { rating: 3 }),
      app("b", { rating: 5 }),
      app("c", { rating: 3, status: "interview" }),
      app("d", { rating: 5, status: "hired" }),
      app("e", { rating: 5, knockout_failed: true }),
    ];
    const ranked = rankCandidates(rows, [card("c", "hire")], NOW).map((r) => r.id);
    expect(ranked).toEqual(["c", "b", "a", "e"]);
  });

  it("prefers recent applicants when everything else is equal", () => {
    const ranked = rankCandidates(
      [app("old", { created_at: "2026-08-01T00:00:00Z" }), app("new", { created_at: "2026-10-27T00:00:00Z" })],
      [],
      NOW,
    );
    expect(ranked[0]?.id).toBe("new");
  });
});

it("safeApplicant never carries contact details", () => {
  const row = { ...app("a"), phone: "+13135550142", email: "a@b.com" } as ApplicantRow;
  const s = safeApplicant(row, [card("a", "hire")]);
  expect(JSON.stringify(s)).not.toMatch(/3135550142|a@b\.com/);
  expect(s).toMatchObject({ role: "Service Advisor", store: "Lansing Ford", link: "/applicants?applicant=a" });
  expect(s.scorecards).toMatchObject({ submitted: 1, hire: 1 });
});

it("parseLinks turns in-app markdown links into links and leaves other text", () => {
  expect(parseLinks("Try [Sam](/applicants?applicant=1) or [x](https://evil.com).")).toEqual([
    { text: "Try " },
    { text: "Sam", href: "/applicants?applicant=1" },
    { text: " or [x](https://evil.com)." },
  ]);
});

describe("pipelineReport", () => {
  const row = (status: string, store: string, region: string | null, role = "Technician") => ({
    status, storeId: `id-${store}`, store, region, role,
  });
  const rows = [
    row("new", "Lansing", "Mid"), row("new", "Lansing", "Mid"), row("interview", "Lansing", "Mid"),
    row("screening", "Flint", null), row("hired", "Flint", null), row("rejected", "Lansing", "Mid"),
  ];
  const opts = { title: "Tech pipeline", subtitle: "role: tech", chart: false };

  it("counts open applicants per store and stage, biggest first, with totals and links", () => {
    const r = pipelineReport(rows, { ...opts, groupBy: "store", includeClosed: false });
    expect(r.columns).toEqual(["Not Contacted", "Contacted", "Interview Scheduled", "Interview Complete", "Offer Pending"]);
    expect(r.rows).toEqual([
      { label: "Lansing", href: "/applicants?store=id-Lansing&view=list", cells: [2, 0, 1, 0, 0], total: 3 },
      { label: "Flint", href: "/applicants?store=id-Flint&view=list", cells: [0, 1, 0, 0, 0], total: 1 },
    ]);
    expect(r.totals).toEqual([2, 1, 1, 0, 0]);
    expect(r.total).toBe(4);
    expect(reportNote(r)).toContain("4 applicants across 2 stores");
  });

  it("can include closed stages and group by region", () => {
    const r = pipelineReport(rows, { ...opts, groupBy: "region", includeClosed: true });
    expect(r.columns).toContain("Hired");
    expect(r.rows.map((x) => [x.label, x.total, x.href])).toEqual([["Mid", 4, null], ["No region", 2, null]]);
  });
});

describe("Ask best fit (screening v3)", () => {
  const STORE = "11111111-1111-4111-8111-111111111111";
  const OFF = "22222222-2222-4222-8222-222222222222";
  const view = { strong: 70, worth: 50, screening: { stores: { [STORE]: { on: true as const, since: "2026-11-01T00:00:00Z" } } } };
  const fit = (storeId: string, reqs: { level: "required" | "nice"; result: "meets" | "not_met" | "unsure" }[]) => ({
    v: 3, status: "scored", score: 0, confirm: [], checked_at: "2026-11-23T00:00:00Z", basis: "x", had_resume: true, store_id: storeId,
    requirements: reqs.map((r, i) => ({ id: `r${i}`, text: r.level === "nice" ? "ASE certification" : `Required ${i}`, evidence: "", ...r })),
  });
  it("ranks by the app-derived score, unscored and OFF-store applicants last", () => {
    const quinn = app("quinn", { dealership_id: STORE, ai_fit: fit(STORE, [{ level: "required", result: "meets" }, { level: "required", result: "meets" }]) });
    const riley = app("riley", { dealership_id: STORE, rating: 5, ai_fit: fit(STORE, [{ level: "required", result: "meets" }, { level: "required", result: "not_met" }]) });
    const offStore = app("off", { dealership_id: OFF, rating: 5, ai_fit: fit(OFF, [{ level: "required", result: "meets" }]) });
    expect(rankCandidates([offStore, riley, quinn], [], NOW, view).map((r) => r.id)).toEqual(["quinn", "riley", "off"]);
  });
  it("hides fit for OFF stores and when no screening info is passed", async () => {
    const { aiFitForAsk } = await import("@/lib/gm-assistant");
    expect(aiFitForAsk(fit(OFF, [{ level: "required", result: "meets" }]), view, OFF)).toBeNull();
    expect(aiFitForAsk(fit(STORE, [{ level: "required", result: "meets" }]), { strong: 70, worth: 50 }, STORE)).toBeNull();
  });
  it("optional items never change the score and unknown required gives no score", async () => {
    const { aiFitForAsk } = await import("@/lib/gm-assistant");
    const a = aiFitForAsk(fit(STORE, [{ level: "required", result: "meets" }, { level: "nice", result: "not_met" }]), view, STORE);
    const b = aiFitForAsk(fit(STORE, [{ level: "required", result: "meets" }, { level: "nice", result: "meets" }]), view, STORE);
    expect(a?.score).toBe(100);
    expect(b?.score).toBe(100);
    expect(aiFitForAsk(fit(STORE, [{ level: "required", result: "unsure" }]), view, STORE)).toMatchObject({ score: null, label: "Needs review" });
  });
});
