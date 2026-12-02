import { describe, expect, it } from "vitest";
import { eventAcceptsStore, eventResults } from "../lib/event-results";

describe("event results and coverage", () => {
  it("counts actual applicants and hires with visit conversion", () => {
    expect(eventResults([{ status: "new" }, { status: "hired" }], 8)).toEqual({ applicants: 2, hires: 1, conversion: 25 });
  });
  it("does not invent conversion when traffic is unavailable", () => {
    expect(eventResults([{ status: "new" }], null).conversion).toBeNull();
  });
  it("accepts a general application only for a covered store", () => {
    expect(eventAcceptsStore(["dallas", "plano"], "plano")).toBe(true);
    expect(eventAcceptsStore(["dallas", "plano"], "houston")).toBe(false);
  });
});