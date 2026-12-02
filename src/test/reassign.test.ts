import { describe, expect, it } from "vitest";
import { reassignAlert, reassignEvent, reassignOptions, reassignText, type ReassignJob } from "@/lib/reassign";
import { smsPrivacy } from "@/lib/sms-privacy";

const job = (id: string, store: string, title: string, manager: string | null, status = "open"): ReassignJob =>
  ({ id, title, dealership_id: store, status, hiring_manager: manager, hiring_manager_user_id: manager ? `u-${manager}` : null });
const stores: Record<string, string> = { s1: "Ann Arbor Ford", s2: "Detroit Chevy" };
const regions: Record<string, string> = { s1: "west", s2: "east" };

describe("reassignOptions", () => {
  const jobs = [
    job("j1", "s1", "Sales", "Zoe"), job("j2", "s1", "Service Advisor", "Amy"),
    job("j3", "s2", "Porter", null), job("j4", "s2", "Sales", "Bob", "closed"),
  ];
  const opts = reassignOptions(jobs, { job_id: "j1", dealership_id: "s1" }, (id) => stores[id] ?? "", (id) => regions[id] ?? null);

  it("lists other open jobs, labeled by manager, managers first", () => {
    expect(opts.map((o) => o.label)).toEqual(["Amy · Service Advisor at Ann Arbor Ford", "No manager yet · Porter at Detroit Chevy"]);
  });
  it("marks region", () => {
    expect(opts.map((o) => o.sameRegion)).toEqual([true, false]);
  });
  it("ignores a stale name with no manager account", () => {
    const [o] = reassignOptions([{ ...job("j9", "s1", "BDC", "Old"), hiring_manager_user_id: null }], { job_id: "j1", dealership_id: "s1" }, () => "X", () => null);
    expect(o?.managerName).toBeNull();
  });
});

describe("reassign wording", () => {
  it("alerts the new manager", () => {
    expect(reassignAlert("Jane Doe", "Sales", "Ann Arbor Ford")).toBe("Jane Doe was reassigned to you for Sales at Ann Arbor Ford.");
  });
  it("texts carry the brand and no applicant details, and pass the privacy filter", () => {
    const link = "https://workwithwerk.com/applicants?applicant=11111111-2222-3333-4444-555555555555";
    const t = reassignText("Sales", "Ann Arbor Ford", link);
    expect(t.startsWith("hireme by WerkandMe:")).toBe(true);
    expect(smsPrivacy(t, link, ["Jane Doe"])).toBe(t);
  });
  it("logs history", () => {
    expect(reassignEvent({ job: "Sales", store: "A" }, { job: "Porter", store: "B", manager: "Amy" })).toBe("Reassigned from Sales at A to Amy (Porter at B)");
    expect(reassignEvent({ job: "Sales", store: "A" }, { job: "Porter", store: "B", manager: null })).toBe("Reassigned from Sales at A to Porter at B");
  });
});
