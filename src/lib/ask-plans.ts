import { z } from "zod";
import { askActionSchema, type SavedAskAction } from "@/lib/ask-actions";

export const MAX_PLAN_STEPS = 25;
export const askPlanStepsSchema = z.array(askActionSchema.refine((a) => a.kind !== "feedback", "Plans use stage, text, note, interview and rating actions only")).min(2).max(MAX_PLAN_STEPS, "A plan is limited to 25 steps. Narrow your request.");
export type SavedAskPlan = { id: string; request: string; steps: SavedAskAction[] };
export type PlanStepResult = { id: string; status: string; message: string };
export function planProgress(steps: PlanStepResult[]) {
  const selected = steps.filter((s) => s.status !== "cancelled");
  const completed = selected.filter((s) => ["done", "failed"].includes(s.status));
  return { total: selected.length, completed: completed.length, succeeded: selected.filter((s) => s.status === "done").length, failed: selected.filter((s) => s.status === "failed").length };
}