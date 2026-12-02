import { describe, expect, it } from "vitest";
import {
  approvalsFrom,
  approvalState,
  blockedByApproval,
  divisionsSummary,
  offersNeedApproval,
  toggleDivision,
} from "@/lib/approvals";
import { parseAutomations } from "@/lib/automations";
import { divisionLabel } from "@/lib/jobs";

const ALL = ["fixed_ops", "variable", "general"] as const;

describe("HR approval setting", () => {
  it("is off unless the group turns it on", () => {
    expect(offersNeedApproval(approvalsFrom({}))).toBe(false);
    expect(offersNeedApproval(approvalsFrom({ approvals: { offers: true } }))).toBe(true);
    expect(offersNeedApproval(approvalsFrom({ approvals: { offers: "yes" } }))).toBe(false);
  });
  it("survives the Automatic texts settings parser", () => {
    expect(parseAutomations({ texts: {}, approvals: { offers: true } }).approvals?.offers).toBe(true);
  });
});

describe("approval state", () => {
  it("follows the timeline", () => {
    expect(approvalState(false, [])).toBe("off");
    expect(approvalState(true, [])).toBe("needed");
    expect(approvalState(true, [{ kind: "offer_approval_requested" }])).toBe("requested");
    expect(approvalState(true, [{ kind: "offer_approval_requested" }, { kind: "offer_approved" }])).toBe("approved");
  });
  it("blocks managers from Offer Pending and Hired until approved, never HR", () => {
    expect(blockedByApproval("hired", "needed", false)).toBe(true);
    expect(blockedByApproval("offer", "requested", false)).toBe(true);
    expect(blockedByApproval("interview", "needed", false)).toBe(false);
    expect(blockedByApproval("hired", "approved", false)).toBe(false);
    expect(blockedByApproval("hired", "needed", true)).toBe(false);
    expect(blockedByApproval("hired", "off", false)).toBe(false);
  });
});

describe("departments", () => {
  it("summarizes, with empty meaning all", () => {
    expect(divisionsSummary(null, divisionLabel)).toBe("All departments");
    expect(divisionsSummary(["variable"], divisionLabel)).toBe("Variable Ops");
  });
  it("toggling off one department from all keeps the others", () => {
    expect(toggleDivision(null, "general", ALL)).toEqual(["fixed_ops", "variable"]);
  });
  it("turning every department back on saves as all", () => {
    expect(toggleDivision(["fixed_ops", "variable"], "general", ALL)).toBeNull();
  });
  it("never leaves someone with no departments", () => {
    expect(toggleDivision(["variable"], "variable", ALL)).toEqual(["variable"]);
  });
});
