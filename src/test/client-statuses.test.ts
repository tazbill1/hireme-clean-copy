import { describe, expect, it } from "vitest";
import { STATUSES, STATUS_LABEL, STATUS_COLOR, isRejection, canSetDoNotHire, AUTO_POOL_STATUSES } from "@/lib/jobs";
import { doNotHireRepeats } from "@/lib/do-not-hire";

describe("client stage list", () => {
  it("is in the client's order with their colors", () => {
    expect(STATUSES.map((s) => STATUS_LABEL[s])).toEqual([
      "Not Contacted", "Contacted", "Interview Scheduled", "Interview Complete", "Offer Pending",
      "Hired", "Not Selected/Offer Up", "Not Qualified/Bad Fit", "Do Not Hire",
    ]);
    expect(STATUSES.map((s) => STATUS_COLOR[s])).toEqual([
      "#4B4B4B", "#93199A", "#4A4AE8", "#2E7DBF", "#1F3A93", "#4A9A3E", "#3C8AA0", "#C8762A", "#E0373A",
    ]);
  });
  it("treats only the three rejection-type stages as needing confirmation", () => {
    expect(STATUSES.filter(isRejection)).toEqual(["rejected", "unqualified", "do_not_hire"]);
  });
  it("lets only HR set Do Not Hire", () => {
    expect(canSetDoNotHire("group_admin", false)).toBe(true);
    expect(canSetDoNotHire("recruiter", false)).toBe(true);
    expect(canSetDoNotHire("hiring_manager", false)).toBe(false);
    expect(canSetDoNotHire("dealer_manager", false)).toBe(false);
    expect(canSetDoNotHire("dealer_manager", true)).toBe(true);
  });
  it("sends Not Selected/Offer Up and Not Qualified to the talent pool", () => {
    expect([...AUTO_POOL_STATUSES].sort()).toEqual(["rejected", "unqualified"]);
  });
  it("warns when a Do Not Hire person applies again", () => {
    const r = doNotHireRepeats([
      { id: "a", status: "do_not_hire", email: "X@y.com" },
      { id: "b", status: "new", email: "x@y.com " },
      { id: "c", status: "new", email: "z@y.com" },
    ]);
    expect([...r]).toEqual(["b"]);
  });
});
