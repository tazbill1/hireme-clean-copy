import { describe, expect, it } from "vitest";
import { askPlanStepsSchema, planProgress } from "@/lib/ask-plans";
const note = { kind: "note", appId: "11111111-1111-4111-8111-111111111111", name: "QA", text: "QA note" };
describe("Ask plan rules", () => {
  it("caps a plan at exactly 25 steps", () => {
    expect(askPlanStepsSchema.safeParse(Array.from({ length: 25 }, () => note)).success).toBe(true);
    expect(askPlanStepsSchema.safeParse(Array.from({ length: 26 }, () => note)).success).toBe(false);
  });
  it("uses only the five existing actions, excluding interview feedback", () => {
    expect(askPlanStepsSchema.safeParse([note, { kind: "feedback", appId: note.appId, name: "QA", interviewId: note.appId, rating: 3, recommendation: "maybe", notes: "QA" }]).success).toBe(false);
  });
  it("excludes unchecked steps while counting failures as finished attempts", () => {
    expect(planProgress([{ id: "1", status: "done", message: "saved" }, { id: "2", status: "failed", message: "blocked" }, { id: "3", status: "cancelled", message: "skipped" }, { id: "4", status: "proposed", message: "waiting" }])).toEqual({ total: 3, completed: 2, succeeded: 1, failed: 1 });
  });
});