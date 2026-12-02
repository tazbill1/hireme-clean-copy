import { describe, expect, it } from "vitest";
import { humanAlertEmailOn, wantsPersonMessage, wantsPersonRecipients } from "@/lib/notifications";
import { parseAutomations } from "@/lib/automations";

const m = (id: string, role: string) => ({ id, user_id: `u-${id}`, role, email: null });
const store = { id: "s1", region_id: "r1" };

describe("wants-a-person alerts", () => {
  it("prefers assigned manager and escalation contact over other store staff", () => {
    const members = [m("tom", "dealer_manager"), m("esc", "recruiter"), m("cody", "hiring_manager")];
    const scopes = ["tom", "cody"].map(member_id => ({ member_id, dealership_id: "s1", region_id: null }));
    expect(wantsPersonRecipients(members, scopes, store, ["u-tom", "u-esc"]).map(m => m.id)).toEqual(["tom", "esc"]);
  });
  it("never alerts an assigned manager without store access", () => {
    expect(wantsPersonRecipients([m("other", "hiring_manager"), m("hr", "recruiter")], [], store, ["u-other"]).map(m => m.id)).toEqual(["hr"]);
  });
  it("go to the store's hiring managers and GM, not other stores'", () => {
    const members = [m("hm", "hiring_manager"), m("gm", "dealer_manager"), m("other", "hiring_manager"), m("hr", "recruiter")];
    const scopes = [
      { member_id: "hm", dealership_id: "s1", region_id: null },
      { member_id: "gm", dealership_id: null, region_id: "r1" },
      { member_id: "other", dealership_id: "s2", region_id: null },
    ];
    expect(wantsPersonRecipients(members, scopes, store).map((x) => x.id)).toEqual(["hm", "gm"]);
  });
  it("fall back to HR, then group admins", () => {
    expect(wantsPersonRecipients([m("hr", "recruiter"), m("ga", "group_admin")], [], store).map((x) => x.id)).toEqual(["hr"]);
    expect(wantsPersonRecipients([m("ga", "group_admin")], [], store).map((x) => x.id)).toEqual(["ga"]);
  });
  it("can go to the recruiter instead of store managers", () => {
    const members = [m("hm", "hiring_manager"), m("hr1", "recruiter"), m("hr2", "recruiter"), m("ga", "group_admin")];
    const scopes = [{ member_id: "hm", dealership_id: "s1", region_id: null }, { member_id: "hr2", dealership_id: "s1", region_id: null }];
    // The applicant's own recruiter first...
    expect(wantsPersonRecipients(members, scopes, store, ["u-hm"], { mode: "recruiter", recruiterIds: ["u-hr1"] }).map((x) => x.id)).toEqual(["hr1"]);
    // ...else recruiters assigned to the store, else every recruiter, else group admins.
    expect(wantsPersonRecipients(members, scopes, store, [], { mode: "recruiter" }).map((x) => x.id)).toEqual(["hr2"]);
    expect(wantsPersonRecipients(members, [], store, [], { mode: "recruiter" }).map((x) => x.id)).toEqual(["hr1", "hr2"]);
    expect(wantsPersonRecipients([m("ga", "group_admin")], [], store, [], { mode: "recruiter" }).map((x) => x.id)).toEqual(["ga"]);
  });
  it("can go to both store managers and the recruiter, once each", () => {
    const members = [m("hm", "hiring_manager"), m("hr", "recruiter")];
    const scopes = [{ member_id: "hm", dealership_id: "s1", region_id: null }];
    expect(wantsPersonRecipients(members, scopes, store, [], { mode: "both", recruiterIds: ["u-hr"] }).map((x) => x.id)).toEqual(["hm", "hr"]);
    // Store has no managers: store list falls back to HR, which is the same person.
    expect(wantsPersonRecipients([m("hr", "recruiter")], [], store, [], { mode: "both" }).map((x) => x.id)).toEqual(["hr"]);
  });
  it("uses the requested wording", () => {
    expect(wantsPersonMessage("Leah Jones", "LG Ford Cincy")).toBe("Leah Jones wants to talk with a person — LG Ford Cincy.");
  });
  it("email alert is off by default", () => {
    expect(humanAlertEmailOn(parseAutomations({}))).toBe(false);
    expect(humanAlertEmailOn(parseAutomations({ texts: {}, humanAlert: { email: true } }))).toBe(true);
  });
});
