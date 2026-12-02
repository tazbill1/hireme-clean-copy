import { describe, expect, it } from "vitest";
import {
  anyRecruiterFirst,
  dueAutoHandoff,
  handoffDays,
  handoffEvent,
  handoffText,
  isHeld,
  openPoolDays,
  routingFrom,
  screenFirstFor,
  stampRouting,
  wantsPersonMode,
  type Routing,
} from "@/lib/routing";
import { parseAutomations } from "@/lib/automations";

const ON = "2026-11-02T15:00:00Z"; // Monday
const app = (over: Partial<{ status: string; created_at: string; dealership_id: string; job_id: string | null }> = {}) => ({
  status: "new",
  created_at: "2026-11-03T15:00:00Z", // Tuesday, after recruiter-first was turned on
  dealership_id: "s1",
  job_id: "j1",
  ...over,
});
const recruiterGroup: Routing = { screenFirst: { mode: "recruiter", since: ON } };

describe("routing settings", () => {
  it("defaults to hiring manager first, 2 hand-off days, 3 open-pool days, store alerts", () => {
    const r = routingFrom({});
    expect(screenFirstFor(r, { storeId: "s1", jobId: "j1" }).mode).toBe("manager");
    expect(handoffDays(r)).toBe(2);
    expect(openPoolDays(r)).toBe(3);
    expect(wantsPersonMode(r)).toBe("store");
    expect(anyRecruiterFirst(r)).toBe(false);
  });

  it("ignores broken saved values", () => {
    expect(routingFrom({ routing: { screenFirst: { mode: "nobody" } } })).toEqual({});
    expect(routingFrom(null)).toEqual({});
  });

  it("survives the Automatic texts settings parser", () => {
    const a = parseAutomations({ texts: {}, routing: { wantsPerson: "both" } });
    expect(a.routing?.wantsPerson).toBe("both");
  });

  it("a job overrides its store, and a store overrides the group", () => {
    const r: Routing = {
      screenFirst: { mode: "manager" },
      stores: { s1: { mode: "recruiter", since: ON } },
      jobs: { j2: { mode: "manager" } },
    };
    expect(screenFirstFor(r, { storeId: "s1", jobId: "j1" })).toMatchObject({ mode: "recruiter", from: "store" });
    expect(screenFirstFor(r, { storeId: "s1", jobId: "j2" })).toMatchObject({ mode: "manager", from: "job" });
    expect(screenFirstFor(r, { storeId: "s2", jobId: null })).toMatchObject({ mode: "manager", from: "group" });
    expect(anyRecruiterFirst(r)).toBe(true);
  });
});

describe("who's held with the recruiter", () => {
  it("holds new and contacted applicants until they're handed off", () => {
    expect(isHeld(recruiterGroup, app(), [])).toBe(true);
    expect(isHeld(recruiterGroup, app({ status: "screening" }), [])).toBe(true);
    expect(isHeld(recruiterGroup, app(), [{ kind: "applied" }, { kind: "handoff" }])).toBe(false);
  });
  it("lets go once they move past Contacted", () => {
    for (const status of ["interview", "rejected", "hired"]) expect(isHeld(recruiterGroup, app({ status }), [])).toBe(false);
  });
  it("never pulls back people who applied before recruiter-first was turned on", () => {
    expect(isHeld(recruiterGroup, app({ created_at: "2026-11-01T15:00:00Z" }), [])).toBe(false);
  });
  it("doesn't hold anyone when the hiring manager goes first", () => {
    expect(isHeld({}, app(), [])).toBe(false);
  });
});

describe("automatic hand-off", () => {
  // Applied Tuesday Nov 3 (Central). 2 business days later = Thursday Nov 5.
  it("waits the group's business days, counted in the store's time zone", () => {
    expect(dueAutoHandoff(recruiterGroup, app(), [], Date.parse("2026-11-04T18:00:00Z"), "America/Detroit")).toBe(false);
    expect(dueAutoHandoff(recruiterGroup, app(), [], Date.parse("2026-11-05T18:00:00Z"), "America/Detroit")).toBe(true);
  });
  it("skips weekends", () => {
    const fri = app({ created_at: "2026-11-06T15:00:00Z" });
    expect(dueAutoHandoff(recruiterGroup, fri, [], Date.parse("2026-11-09T18:00:00Z"), "America/Detroit")).toBe(false); // Mon = 1
    expect(dueAutoHandoff(recruiterGroup, fri, [], Date.parse("2026-11-10T18:00:00Z"), "America/Detroit")).toBe(true); // Tue = 2
  });
  it("never when hand-off days is 0, or once handed off", () => {
    const later = Date.parse("2026-11-20T18:00:00Z");
    expect(dueAutoHandoff({ ...recruiterGroup, handoffDays: 0 }, app(), [], later)).toBe(false);
    expect(dueAutoHandoff(recruiterGroup, app(), [{ kind: "handoff" }], later)).toBe(false);
  });
});

describe("stampRouting", () => {
  const now = "2026-11-13T12:00:00.000Z";
  it("stamps recruiter-first when it's turned on and keeps the time while it stays on", () => {
    const first = stampRouting({ screenFirst: { mode: "recruiter" }, stores: { s1: { mode: "recruiter" } } }, {}, now);
    expect(first.screenFirst).toEqual({ mode: "recruiter", since: now });
    expect(first.stores?.["s1"]).toEqual({ mode: "recruiter", since: now });
    const again = stampRouting({ screenFirst: { mode: "recruiter" } }, first, "2026-12-01T00:00:00.000Z");
    expect(again.screenFirst?.since).toBe(now);
  });
  it("drops the time for hiring-manager-first, and restarts it when turned back on", () => {
    const off = stampRouting({ screenFirst: { mode: "manager", since: "x" } }, { screenFirst: { mode: "recruiter", since: now } }, now);
    expect(off.screenFirst).toEqual({ mode: "manager" });
    const back = stampRouting({ screenFirst: { mode: "recruiter" } }, off, "2026-12-01T00:00:00.000Z");
    expect(back.screenFirst?.since).toBe("2026-12-01T00:00:00.000Z");
  });
  it("ignores a since time sent from the browser", () => {
    const r = stampRouting({ jobs: { j1: { mode: "recruiter", since: "1999-01-01T00:00:00Z" } } }, {}, now);
    expect(r.jobs?.["j1"]?.since).toBe(now);
  });
});

describe("wording", () => {
  it("timeline lines", () => {
    expect(handoffEvent({ manager: "Dana" })).toBe("Sent to Dana.");
    expect(handoffEvent({ autoDays: 2 })).toBe("Recruiter didn't act within 2 business days, so hireme sent them to the hiring manager.");
  });
  it("manager text carries the program name and no applicant details", () => {
    const t = handoffText("Service Advisor", "Northside Ford", "https://x/applicants?applicant=1");
    expect(t.startsWith("hireme by WerkandMe:")).toBe(true);
    expect(t).toContain("Service Advisor at Northside Ford");
  });
});
