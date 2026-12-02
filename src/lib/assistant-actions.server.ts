import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { askActionSchema, describeAction, type AskAction, type SavedAskAction } from "@/lib/ask-actions";
import { nextSendTime } from "@/lib/messaging/core";

type DB = SupabaseClient<Database>;

export async function proposeAssistantAction(sb: DB, orgId: string, userId: string, raw: AskAction): Promise<SavedAskAction> {
  const action = askActionSchema.parse(raw);
  const { data: app, error } = await sb.from("applications").select("id, full_name, status, rating, job_id, dealership_id").eq("org_id", orgId).eq("id", action.appId).is("archived_at", null).is("merged_into_id", null).maybeSingle();
  if (error || !app) throw new Error("You don't have permission to change this applicant.");
  action.name = app.full_name;
  let description = describeAction(action);
  const details: Record<string, Json | undefined> = { ...action, description, from: app.status, previousRating: app.rating };
  const { data: store } = await sb.from("dealerships").select("timezone, interview_minutes, address, name").eq("org_id", orgId).eq("id", app.dealership_id).maybeSingle();
  if (action.kind === "text") {
    const { data: settings } = await sb.from("messaging_settings").select("mode, send_start, send_end, send_days").eq("org_id", orgId).single();
    if (!settings) throw new Error("Texting isn't set up for this group.");
    details["mode"] = settings.mode;
    const timeZone = store?.timezone || "America/Chicago";
    const at = nextSendTime(Date.now(), { start: settings.send_start, end: settings.send_end, days: settings.send_days, timeZone });
    description += ` · ${settings.mode === "live" ? "Live — real text" : "Demo — no real delivery"} · ${at ? `Next allowed delivery: ${new Date(at).toLocaleString("en-US", { timeZone })} (${timeZone})` : "Blocked: no texting days"}. Penny will pause while you handle these texts. Consent and STOP are checked again before sending.`;
  }
  if (action.kind === "interview") {
    if (Date.parse(action.startsAt) <= Date.now()) throw new Error("Choose a future interview time.");
    description += ` · ${store?.interview_minutes ?? 30} minutes · ${store?.address || store?.name || "Store"}. Moves to Interview Scheduled; normal applicant and assigned-interviewer confirmation emails follow this group's email mode.`;
    const { data: email } = await sb.from("messaging_settings").select("email_mode").eq("org_id", orgId).maybeSingle();
    description += ` Email: ${email?.email_mode === "live" ? "Live — real notices" : "Practice — no real delivery"}.`;
    details["emailMode"] = email?.email_mode ?? "practice";
  }
  if (action.kind === "feedback") {
    const { data: mine } = await sb.from("interview_scorecards").select("feedback_rating,feedback_on_time,feedback_experience,feedback_culture,feedback_recommend,feedback_recommendation,feedback_notes").eq("org_id", orgId).eq("interview_id", action.interviewId).eq("author_id", userId).maybeSingle();
    details["feedback"] = { rating: action.rating ?? mine?.feedback_rating ?? null, onTime: mine?.feedback_on_time ?? null, experience: mine?.feedback_experience ?? null, culture: mine?.feedback_culture ?? null, recommend: mine?.feedback_recommend ?? null, recommendation: action.recommendation ?? mine?.feedback_recommendation ?? null, notes: [mine?.feedback_notes, action.notes].filter(Boolean).join("\n").slice(0, 2000) };
  }
  details["description"] = description;
  const { data: allowed, error: permissionError } = await sb.rpc("can_assistant_action", { _org: orgId, _app: app.id, _type: action.kind, _details: details, _uid: userId });
  if (permissionError || !allowed) throw new Error("Your role doesn't allow this action for this applicant.");
  const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
  const { staffSmsName } = await import("@/lib/sms-identity.server");
  const { data: identity } = await sb.auth.getUser();
  const meta = identity.user?.user_metadata;
  const requesterName = String(meta?.["full_name"] || meta?.["name"] || identity.user?.email || await staffSmsName(admin, orgId, userId));
  const { data: saved, error: saveError } = await admin.from("assistant_actions").insert({ org_id: orgId, requested_by: userId, requester_name: requesterName, action_type: action.kind, application_id: app.id, job_id: app.job_id, details }).select("id").single();
  if (saveError || !saved) throw new Error("Couldn't save this proposal. Nothing was changed.");
  return { ...action, description, actionId: saved.id };
}

export async function completeAssistantSideEffects(sb: DB, orgId: string, userId: string, id: string) {
  const { data: action } = await sb.from("assistant_actions").select("*").eq("org_id", orgId).eq("requested_by", userId).eq("id", id).single();
  if (!action || !["confirmed", "done"].includes(action.status)) return;
  if (action.action_type !== "text" && action.action_type !== "interview") return;
  const { data: allowed } = await sb.rpc("can_assistant_action", { _org: orgId, _app: action.application_id, _type: action.action_type, _details: action.details, _uid: userId });
  if (!allowed) throw new Error("You no longer have permission to finish this action.");
  const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
  // One durable claim: retries never re-enqueue a text or resend interview notices.
  const { data: claimed, error } = await admin.from("assistant_actions").update({ execution_started_at: new Date().toISOString() }).eq("id", id).eq("status", action.status).is("execution_started_at", null).select("id").maybeSingle();
  if (error) throw new Error("Couldn't claim this action safely.");
  if (!claimed) return;
  if (action.action_type === "interview") {
    const result = action.result;
    const interviewId = result && typeof result === "object" && !Array.isArray(result) ? result["interviewId"] : null;
    if (typeof interviewId !== "string") return;
    const { emailApplicant } = await import("@/lib/email/applicant.server");
    const { emailInterviewStaff } = await import("@/lib/email/interview-staff.server");
    const proposal = askActionSchema.parse(action.details);
    if (proposal.kind !== "interview") return;
    try {
      await emailApplicant(admin, action.application_id, { kind: "interview", startsAt: proposal.startsAt });
      const invite = await emailInterviewStaff(admin, interviewId);
      return invite.note ? `Interview saved. ${invite.note}` : undefined;
    } catch {
      return "Interview saved, but a confirmation notice could not be completed. Review the applicant before sending another notice.";
    }
  }
  try {
    const proposal = askActionSchema.parse(action.details);
    if (proposal.kind !== "text") throw new Error("Invalid text proposal");
    const { takeOverTexts } = await import("@/lib/texting-takeover.server");
    const { queueText, deliverDue } = await import("@/lib/messaging/outbox.server");
    await takeOverTexts(admin, action.application_id, userId);
    const row = await queueText(admin, { applicationId: action.application_id, party: "candidate", purpose: "staff_reply", body: proposal.text, senderName: action.requester_name, senderUserId: userId, assistantActionId: id });
    if (row.status === "queued" && row.scheduled_for && Date.parse(row.scheduled_for) <= Date.now()) await deliverDue(admin, { ids: [row.id] });
    const { data: after } = await admin.from("messages").select("status,error,scheduled_for").eq("id", row.id).single();
    const status = after?.status ?? row.status;
    const ok = !["blocked", "failed"].includes(status);
    const message = `${proposal.name}: ${status === "simulated" ? "Text sent (demo)" : status === "queued" ? "Text queued for the texting window" : `Text ${status}`} — "${proposal.text}"${!ok ? ` (${after?.error ?? row.error ?? "Not sent"})` : ""}`;
    const { error: finishError } = await admin.rpc("finish_assistant_text", { _id: id, _success: ok, _result: { message, messageId: row.id, deliveryStatus: status } });
    if (finishError) throw new Error("Text outcome needs review; do not resend.");
  } catch (e) {
    const { error: finishError } = await admin.rpc("finish_assistant_text", { _id: id, _success: false, _result: { message: e instanceof Error ? e.message : "Text failed; review before retrying" } });
    if (finishError) throw new Error("Outcome couldn't be recorded. Review the applicant's texts before retrying.");
  }
}