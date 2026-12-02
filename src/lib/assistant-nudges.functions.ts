import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NUDGE_LIMIT, SNOOZE_MS, nudgeText } from "@/lib/assistant-nudges";
import type { SavedAskAction } from "@/lib/ask-actions";
import type { SavedAskPlan } from "@/lib/ask-plans";

export const askNudges = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string; refresh?: boolean }) => z.object({ orgId: z.string().uuid(), refresh: z.boolean().default(false) }).parse(input))
  .handler(async ({ data, context }) => {
    if (data.refresh) {
      const { error } = await context.supabase.rpc("check_assistant_nudges", { _org: data.orgId });
      if (error) throw new Error("Couldn't check suggestions. Try again.");
    }
    const { data: rows, error } = await context.supabase.from("assistant_nudges").select("id,message,nudge_type,application_ids,interview_ids,reminder_texted_at", { count: "exact" })
      .eq("org_id", data.orgId).eq("user_id", context.userId).eq("active", true).eq("status", "new").order("created_at", { ascending: false });
    if (error) throw new Error("Couldn't load suggestions.");
    return { nudges: (rows ?? []).slice(0, NUDGE_LIMIT), count: rows?.length ?? 0 };
  });

export const respondAskNudge = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string; id: string; response: "do" | "dismiss" | "snooze" }) => z.object({ orgId: z.string().uuid(), id: z.string().uuid(), response: z.enum(["do", "dismiss", "snooze"]) }).parse(input))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    // Recompute before proposing: stale targets or lost access must never enter an action card.
    const { error: checkError } = await sb.rpc("check_assistant_nudges", { _org: data.orgId });
    if (checkError) throw new Error("Couldn't verify this suggestion.");
    const { data: nudge } = await sb.from("assistant_nudges").select("*").eq("org_id", data.orgId).eq("user_id", context.userId).eq("id", data.id).eq("active", true).eq("status", "new").maybeSingle();
    if (!nudge) throw new Error("This suggestion has changed or is no longer available.");
    let actions: SavedAskAction[] = [];
    let plan: SavedAskPlan | undefined;
    let reply = "";
    if (data.response === "do") {
      if (nudge.application_ids.length > 25) throw new Error("A plan is limited to 25 steps. Narrow this group in Ask before proposing actions.");
      const { data: apps, error } = await sb.from("applications").select("id,full_name").eq("org_id", data.orgId).in("id", nudge.application_ids).order("id");
      if (error || apps?.length !== nudge.application_ids.length) throw new Error("Some applicants are no longer available.");
      if (["no_interviewer", "no_feedback"].includes(nudge.nudge_type)) {
        // Follow-up notes are existing confirmed actions; never invent scores or assign staff implicitly.
        const { proposeAssistantAction } = await import("@/lib/assistant-actions.server");
        for (const app of apps) actions.push(await proposeAssistantAction(sb, data.orgId, context.userId, { kind: "note", appId: app.id, name: app.full_name, text: nudge.nudge_type === "no_interviewer" ? "Follow up: confirm who will conduct the upcoming interview." : "Follow up: interviewer feedback is overdue; request the interviewer's assessment." }));
        reply = nudge.nudge_type === "no_interviewer"
          ? `Review the follow-up notes below. Confirm the interviewer on Team for ${apps.map((a) => `[${a.full_name}](/applicants?applicant=${a.id}&tab=interview)`).join(", ")}; these notes do not assign an interviewer.`
          : `Review the follow-up notes below, then record your own feedback for ${apps.map((a) => `[${a.full_name}](/applicants?applicant=${a.id}&tab=interview)`).join(", ")}. Penny will not invent interview scores.`;
      } else {
        const { proposeAssistantAction } = await import("@/lib/assistant-actions.server");
        for (const app of apps) actions.push(await proposeAssistantAction(sb, data.orgId, context.userId, { kind: "text", appId: app.id, name: app.full_name, text: nudgeText(nudge.nudge_type).replace("{name}", app.full_name.split(" ")[0] || app.full_name) }));
        reply = "Review the exact texts and delivery mode below. Nothing is sent until you confirm.";
      }
      if (actions.length > 1) {
        const { data: planId, error: planError } = await sb.rpc("create_assistant_plan", { _org: data.orgId, _request: nudge.message, _ids: actions.map((a) => a.actionId) });
        if (planError || !planId) throw new Error("Couldn't create the plan. Nothing was changed.");
        plan = { id: planId, request: nudge.message, steps: actions }; actions = [];
      }
    }
    const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
    const { error } = await admin.from("assistant_nudges").update({ status: data.response === "do" ? "acted on" : data.response === "dismiss" ? "dismissed" : "snoozed", snooze_until: data.response === "snooze" ? new Date(Date.now() + SNOOZE_MS).toISOString() : null, updated_at: new Date().toISOString() })
      .eq("org_id", data.orgId).eq("user_id", context.userId).eq("id", nudge.id).eq("status", "new");
    if (error) throw new Error("Couldn't save your suggestion choice.");
    return { reply, actions, plan, interviewIds: nudge.interview_ids };
  });