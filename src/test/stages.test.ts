import { afterEach, describe, expect, it } from "vitest";
import { BOARD_SHORT_LABEL, DEFAULT_STATUS_LABEL, STATUS_LABEL } from "@/lib/jobs";
import { applyStageSettings, cleanStages, isHiddenStage, stageLabel, stagesFrom, stagesProblem } from "@/lib/stages";
import { statusEventMessage, statusFromEventMessage } from "@/lib/status-log";

afterEach(() => applyStageSettings({}));

describe("stage names", () => {
  it("reads saved names and ignores junk", () => {
    expect(stagesFrom({ stages: { labels: { interview: "Meet & greet" }, hidden: ["offer"] } }))
      .toEqual({ labels: { interview: "Meet & greet" }, hidden: ["offer"] });
    expect(stagesFrom({ stages: { hidden: ["new"] } })).toEqual({});
    expect(stagesFrom(null)).toEqual({});
  });

  it("keeps only real renames", () => {
    expect(cleanStages({ labels: { new: "  ", screening: DEFAULT_STATUS_LABEL.screening, interview: " Meet ", bogus: "x" }, hidden: ["offer", "offer"] }))
      .toEqual({ labels: { interview: "Meet" }, hidden: ["offer"] });
    expect(cleanStages({})).toEqual({});
  });

  it("falls back to the built-in name", () => {
    expect(stageLabel({ labels: { interview: "Meet" } }, "interview")).toBe("Meet");
    expect(stageLabel({}, "interview")).toBe(DEFAULT_STATUS_LABEL.interview);
  });

  it("catches two stages with the same name", () => {
    expect(stagesProblem({})).toBeNull();
    expect(stagesProblem({ labels: { interview: DEFAULT_STATUS_LABEL.screening.toUpperCase() } })).toMatch(/two stages/);
  });

  it("applies and resets names in the app", () => {
    applyStageSettings({ labels: { interview: "Meet" }, hidden: ["offer"] });
    expect(STATUS_LABEL.interview).toBe("Meet");
    expect(BOARD_SHORT_LABEL.interview).toBe("Meet");
    expect(isHiddenStage("offer")).toBe(true);
    applyStageSettings({});
    expect(STATUS_LABEL.interview).toBe(DEFAULT_STATUS_LABEL.interview);
    expect(isHiddenStage("offer")).toBe(false);
  });

  it("keeps timeline history readable after a rename", () => {
    applyStageSettings({ labels: { interview: "Meet" } });
    const msg = statusEventMessage("interview");
    expect(msg).toBe(`Moved to ${DEFAULT_STATUS_LABEL.interview}`);
    expect(statusFromEventMessage(msg)).toBe("interview");
  });
});
