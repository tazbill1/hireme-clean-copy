import { describe, expect, it } from "vitest";
import { cleanRequirements, newRequirementId, parseRequirements } from "@/lib/ai-fit";

const reqs = [{ id: "forklift", text: "Forklift certification" }, { id: "license", text: "Valid driver's license" }];
const now = new Date("2026-11-23T12:00:00Z");

describe("must-haves on a job", () => {
  it("parses only valid, unique entries", () => {
    expect(parseRequirements(null)).toEqual([]);
    expect(parseRequirements([{ id: "a", text: "OK text" }, { id: "a", text: "Dup id" }, { id: "b", text: "" }, "x"])).toEqual([{ id: "a", text: "OK text" }]);
  });
  it("makes readable unique ids", () => {
    expect(newRequirementId("Forklift certification!", [])).toBe("forklift-certification");
    expect(newRequirementId("Forklift certification", ["forklift-certification"])).toBe("forklift-certification-2");
  });
  it("drops blanks and duplicates before saving, max 8", () => {
    const list = cleanRequirements([{ id: "a", text: "  ASE   cert " }, { id: "b", text: "ase cert" }, { id: "c", text: " " }]);
    expect(list).toEqual([{ id: "a", text: "ASE cert", level: "required" }]);
    expect(cleanRequirements(Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, text: `Thing ${i}` })))).toHaveLength(8);
  });
});

