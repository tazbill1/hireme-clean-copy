import { describe, expect, it } from "vitest";
import { askActionsSchema, describeAction, isUpdateCommand, mentionedIds, needsRejectConfirm } from "@/lib/ask-actions";

const id = "11111111-1111-4111-8111-111111111111";

describe("ask actions", () => {
  it("detects #update at the start only", () => {
    expect(isUpdateCommand("#update @Sam was great")).toBe(true);
    expect(isUpdateCommand("  #UPDATE @Sam")).toBe(true);
    expect(isUpdateCommand("please #update Sam")).toBe(false);
  });
  it("keeps only picked mentions still in the text", () => {
    const picked = [{ id, name: "Sam Jones" }, { id: "x", name: "Ann Lee" }];
    expect(mentionedIds("#update @Sam Jones great", picked)).toEqual([{ id, name: "Sam Jones" }]);
  });
  it("rejection stages need the extra confirm, others do not", () => {
    expect(needsRejectConfirm([{ kind: "stage", appId: id, name: "Sam", to: "rejected" }])).toBe(true);
    expect(needsRejectConfirm([{ kind: "stage", appId: id, name: "Sam", to: "do_not_hire" }])).toBe(true);
    expect(needsRejectConfirm([{ kind: "stage", appId: id, name: "Sam", to: "interview" }])).toBe(false);
  });
  it("rejects unknown stages and out-of-range ratings", () => {
    expect(askActionsSchema.safeParse([{ kind: "stage", appId: id, name: "Sam", to: "promoted" }]).success).toBe(false);
    expect(askActionsSchema.safeParse([{ kind: "feedback", appId: id, name: "Sam", interviewId: id, rating: 6, recommendation: null, notes: "" }]).success).toBe(false);
  });
  it("describes a stage move with the client label", () => {
    expect(describeAction({ kind: "stage", appId: id, name: "Sam", to: "interview" })).toBe("Move Sam to Interview Scheduled");
  });
});
