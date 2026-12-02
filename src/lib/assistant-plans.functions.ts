import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { PlanStepResult } from "@/lib/ask-plans";

const identity = z.object({ orgId: z.string().uuid(), planId: z.string().uuid() });
const command = identity.extend({ operation: z.enum(["read", "approve", "cancel", "step"]), selectedIds: z.array(z.string().uuid()).max(25).default([]), actionId: z.string().uuid().optional(), confirmRejection: z.boolean().default(false) });

export const manageAskPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: z.input<typeof command>) => command.parse(input))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const { data: owned, error: accessError } = await sb.from("assistant_plans").select("id,status").eq("org_id", data.orgId).eq("requested_by", context.userId).eq("id", data.planId).single();
    if (accessError || !owned) throw new Error("Plan not found or not available to your account.");
    if (data.operation === "approve" || data.operation === "cancel") {
      const { error } = await sb.rpc("approve_assistant_plan", { _org: data.orgId, _plan: data.planId, _selected: data.selectedIds, _cancel: data.operation === "cancel", _confirm_rejection: data.confirmRejection });
      if (error) throw new Error(error.message);
    }
    if (data.operation === "step") {
      if (!data.actionId) throw new Error("Choose a plan step.");
      const { error } = await sb.rpc("run_assistant_plan_step", { _org: data.orgId, _plan: data.planId, _action: data.actionId, _confirm_rejection: data.confirmRejection });
      if (error) throw new Error(error.message);
      const { completeAssistantSideEffects } = await import("@/lib/assistant-actions.server");
      try {
        await completeAssistantSideEffects(sb, data.orgId, context.userId, data.actionId);
      } catch (e) {
        // Keep the audit truthful and allow the following steps to continue, without replaying a possibly queued text.
        const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
        const { error: recordError } = await admin.from("assistant_actions").update({ status: "failed", failed_at: new Date().toISOString(), result: { message: `This step needs review; do not resend. ${e instanceof Error ? e.message : "Couldn't finish the action."}` } }).eq("org_id", data.orgId).eq("requested_by", context.userId).eq("plan_id", data.planId).eq("id", data.actionId).eq("status", "confirmed");
        if (recordError) throw new Error("Couldn't record this outcome. Check progress before retrying.");
      }
    }
    const { data: plan, error } = await sb.rpc("refresh_assistant_plan", { _org: data.orgId, _plan: data.planId });
    if (error || !plan) throw new Error(error?.message ?? "Couldn't read the plan outcome.");
    const { data: rows, error: stepsError } = await sb.from("assistant_actions").select("id,status,result,details").eq("org_id", data.orgId).eq("requested_by", context.userId).eq("plan_id", data.planId).order("plan_position");
    if (stepsError) throw new Error("Couldn't read the steps. Do not resend the plan.");
    const steps: PlanStepResult[] = (rows ?? []).map((row) => {
      const result = row.result;
      return { id: row.id, status: row.status, message: result && typeof result === "object" && !Array.isArray(result) && typeof result["message"] === "string" ? result["message"] : row.status === "cancelled" ? "Skipped — nothing was changed." : "Waiting" };
    });
    return { status: plan.status, steps };
  });