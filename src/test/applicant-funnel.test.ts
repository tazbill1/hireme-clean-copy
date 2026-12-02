import { describe, expect, it } from "vitest";
import { duplicateIds, isUnseen, nameKey, needsAttention } from "@/lib/applicant-funnel";

const now = Date.parse("2026-11-04T12:00:00Z");
const ago = (d: number) => new Date(now - d * 86400000).toISOString();

describe("needsAttention", () => {
  it("flags open applicants with nothing in 3+ days", () => {
    expect(needsAttention({ status: "new", status_changed_at: ago(4), created_at: ago(5), needs_attention: null }, undefined, now)).toBe(true);
  });
  it("a contact within 3 days clears it", () => {
    expect(needsAttention({ status: "new", status_changed_at: ago(4), created_at: ago(5), needs_attention: null }, { lastContacted: ago(1), lastReply: null }, now)).toBe(false);
  });
  it("ignores hired and rejected", () => {
    expect(needsAttention({ status: "hired", status_changed_at: ago(9), created_at: ago(9), needs_attention: null }, undefined, now)).toBe(false);
  });
});

describe("duplicates", () => {
  it("matches Mike vs Michael with same last name", () => {
    expect(nameKey("Mike Smith")).toBe(nameKey("Michael J Smith"));
    const ids = duplicateIds([{ id: "1", email: "a@x.com", phone: null, full_name: "Mike Smith" }, { id: "2", email: "b@x.com", phone: null, full_name: "Michael Smith" }]);
    expect([...ids].sort()).toEqual(["1", "2"]);
  });
  it("matches shared phone and email", () => {
    expect(duplicateIds([{ id: "1", email: "a@x.com", phone: "(555) 111-2222", full_name: "A B" }, { id: "2", email: "c@x.com", phone: "5551112222", full_name: "C D" }]).size).toBe(2);
    expect(duplicateIds([{ id: "1", email: "A@x.com", phone: null, full_name: "A B" }, { id: "2", email: "a@x.com", phone: null, full_name: "C D" }]).size).toBe(2);
  });
  it("same candidate applying twice is not a duplicate", () => {
    expect(duplicateIds([{ id: "1", email: "a@x.com", phone: null, full_name: "A B", candidate_id: "c" }, { id: "2", email: "a@x.com", phone: null, full_name: "A B", candidate_id: "c" }]).size).toBe(0);
  });
});

describe("isUnseen", () => {
  const s = { baseline: ago(2), seen: { x: ago(1) } };
  it("new move after baseline is unseen until opened", () => {
    expect(isUnseen({ id: "y", status_changed_at: ago(1) }, s)).toBe(true);
    expect(isUnseen({ id: "x", status_changed_at: ago(1) }, s)).toBe(false);
  });
  it("moves before tracking started are not flagged", () => {
    expect(isUnseen({ id: "y", status_changed_at: ago(3) }, s)).toBe(false);
  });
});
