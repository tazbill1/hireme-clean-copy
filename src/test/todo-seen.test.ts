import { describe, expect, it } from "vitest";
import { baselineSeen, markSeen, unseenKeys } from "@/lib/todo-seen";

describe("to-do red dots", () => {
  it("treats existing tasks as seen on first visit", () => {
    expect(unseenKeys(["a", "b"], baselineSeen(["a", "b"], null)).size).toBe(0);
  });
  it("counts only tasks added since last viewed (11 total, 2 new)", () => {
    const all = Array.from({ length: 11 }, (_, i) => `t${i}`);
    expect(unseenKeys(all, all.slice(0, 9)).size).toBe(2);
  });
  it("clears a dot once that task is clicked", () => {
    const seen = markSeen(["a"], "b", ["a", "b", "c"]);
    expect([...unseenKeys(["a", "b", "c"], seen)]).toEqual(["c"]);
  });
});
