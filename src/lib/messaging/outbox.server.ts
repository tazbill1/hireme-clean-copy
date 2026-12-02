import { FRIENDLY_PURPOSES, friendlyText } from "@/lib/friendly-sms";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { automatedText, humanOwnsTexts } from "@/lib/texting-lifecycle";
import {
  defaultMessagingSettings,
  messagingSettingsSchema,
  type MessagingSettings,
} from "@/lib/messaging-settings";
import { candidateHasTextConsent, decideDelivery, keywordReply, toE164, type Keyword } from "@/lib/messaging/core";
import {
  TWILIO_UNSUBSCRIBED,
  TwilioError,
  sendTwilio,
  twilioConfigured,
} from "@/lib/messaging/twilio.server";
import { deliverEmail, loadEmailSettings, type EmailSettings } from "@/lib/email/outbox.server";
import { smsPrivacy, smsLink } from "@/lib/sms-privacy";

type DB = SupabaseClient<Database>;
export type Party = "candidate" | "manager";

export async function loadSettings(sb: DB, orgId: string): Promise<MessagingSettings> {
  const { data } = await sb
    .from("messaging_settings")
    .select("*")
    .eq("org_id", orgId)
    .maybeSingle();
  const parsed = data ? messagingSettingsSchema.safeParse(data) : null;
  return parsed?.success ? parsed.data : defaultMessagingSettings();
}

/** The store's hiring contact, with job-level overrides winning. */
export function managerContact(
  store: { manager_name: string | null; manager_phone: string | null },
  job: { hiring_manager: string | null; hiring_manager_phone: string | null } | null,
) {
  return {
    name: job?.hiring_manager?.trim() || store.manager_name?.trim() || "the hiring manager",
    phone: toE164(job?.hiring_manager_phone) ?? toE164(store.manager_phone),
  };
}

/** Who gets escalations: job override, then the store's escalation contact. */
export function escalationContact(
  store: { escalation_name: string | null; escalation_phone: string | null },
  job: { escalation_name: string | null; escalation_phone: string | null } | null,
) {
  return {
    name: job?.escalation_name?.trim() || store.escalation_name?.trim() || null,
    phone: toE164(job?.escalation_phone) ?? toE164(store.escalation_phone),
  };
}

/**
 * Put a text in the outbox. Checks the number, opt-outs, candidate consent and the
 * texting window; texts outside the window wait for the next one. The delivery job
 * (deliverDue) sends what's due: simulated in practice mode, through Twilio when live.
 */
export async function queueText(
  sb: DB,
  input: {
    applicationId: string;
    party: Party;
    body: string;
    purpose: string;
    /** Defaults: the candidate's phone, or the job/store hiring contact for managers. */
    to?: string | null;
    isKeywordReply?: boolean;
    senderName?: string;
    senderUserId?: string;
    assistantActionId?: string;
    hiringReminderId?: string;
    /** Staff first name for the friendly greeting (defaults to the job/store manager name). */
    recipientName?: string | null;
    now?: number;
  },
) {
  const now = input.now ?? Date.now();
  const { data: app, error } = await sb
    .from("applications")
    .select("id, full_name, org_id, dealership_id, job_id, phone, candidate_id, profile, ai_paused_at, needs_attention")
    .eq("id", input.applicationId)
    .single();
  if (error || !app) throw new Error("Applicant not found.");
  const [{ data: store }, { data: job }, settings] = await Promise.all([
    sb
      .from("dealerships")
      .select("name, assistant_name, sms_number, timezone, manager_name, manager_phone")
      .eq("id", app.dealership_id)
      .single(),
    sb
      .from("jobs")
      .select("hiring_manager, hiring_manager_phone")
      .eq("id", app.job_id)
      .maybeSingle(),
    loadSettings(sb, app.org_id),
  ]);
  const defaultTo =
    input.party === "candidate"
      ? app.phone
      : store
        ? managerContact(store, job ?? null).phone
        : null;
  const to = toE164(input.to === undefined ? defaultTo : input.to);

  const [optOut, candidate] = await Promise.all([
    to
      ? sb.from("sms_opt_outs").select("id").eq("org_id", app.org_id).eq("phone", to).maybeSingle()
      : Promise.resolve({ data: null }),
    input.party === "candidate" && app.candidate_id
      ? sb
          .from("candidates")
          .select("sms_opt_in, sms_opted_out_at, consent_source")
          .eq("org_id", app.org_id)
          .eq("id", app.candidate_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const consent = candidateHasTextConsent(candidate.data, app.profile);
  const window = {
    start: settings.send_start,
    end: settings.send_end,
    days: settings.send_days,
    timeZone: store?.timezone || "America/Chicago",
  };
  const decide = (phone: string | null) =>
    decideDelivery({
      to: phone,
      party: input.party,
      optedOut: !!optOut.data || !!candidate.data?.sms_opted_out_at,
      candidateConsent: consent,
      isKeywordReply: input.isKeywordReply,
      now,
      window,
    });
  let decision = decide(to);
  let note: string | null = null;
  // Practice mode: test stores often have no phone numbers yet, so let those through
  // (consent, STOP and the texting window still apply). Live mode always blocks them.
  if (settings.mode === "practice" && !to) {
    decision = decide("+15550000107");
    note = "No mobile number on file (practice only)";
  }
  if (decision.status !== "blocked" && humanOwnsTexts(app) && automatedText(input.purpose))
    decision = { status: "blocked", reason: "A team member is handling these texts" };

  const { data: row, error: insertError } = await sb
    .from("messages")
    .insert({
      org_id: app.org_id,
      application_id: app.id,
      party: input.party,
      direction: "out",
      channel: "sms",
      body: input.party === "candidate" ? input.body : smsPrivacy(input.party === "manager" && FRIENDLY_PURPOSES.has(input.purpose) ? friendlyText(input.body, { name: input.recipientName ?? (store ? managerContact(store, job ?? null).name : null), timeZone: store?.timezone, now, seed: app.id }) : input.body, smsLink(app.id), [app.full_name]),
      purpose: input.purpose,
      sender_name: input.senderName ?? store?.assistant_name ?? "Penny",
      sender_user_id: input.senderUserId ?? null,
      assistant_action_id: input.assistantActionId ?? null,
      hiring_reminder_id: input.hiringReminderId ?? null,
      to_phone: to,
      from_phone: toE164(store?.sms_number),
      status: decision.status,
      scheduled_for:
        decision.status === "queued" ? new Date(decision.scheduledFor).toISOString() : null,
      error: decision.status === "blocked" ? decision.reason : note,
    })
    .select("id, status, scheduled_for, error")
    .single();
  if (insertError) throw new Error(insertError.message);
  return row;
}

/**
 * Send every queued text that's due. Practice mode marks them "simulated" (shown in the
 * app, never sent). Live mode sends through Twilio. Rechecks opt-outs at send time.
 * Uses the admin client; called by the scheduled job and right after a text is queued.
 */
export async function deliverDue(
  sb: DB,
  opts: { now?: number; statusCallback?: string; limit?: number; ids?: string[] } = {},
) {
  const now = opts.now ?? Date.now();
  let q = sb
    .from("messages")
    .select("id, org_id, application_id, party, channel, to_phone, from_phone, to_email, subject, body, purpose, hiring_reminder_id")
    .eq("status", "queued")
    .lte("scheduled_for", new Date(now).toISOString())
    .order("scheduled_for")
    .limit(opts.limit ?? 200);
  if (opts.ids) q = q.in("id", opts.ids);
  const { data: due } = await q;
  const settingsByOrg = new Map<string, MessagingSettings>();
  const emailSettingsByOrg = new Map<string, EmailSettings>();
  const result = { sent: 0, simulated: 0, failed: 0, blocked: 0 };
  if (!opts.ids) {
    const { deliverServiceSms } = await import("@/lib/staff-sms-outbox.server");
    await deliverServiceSms(sb);
  }

  for (const m of due ?? []) {
    // Claim the message so two runs never send it twice.
    const { data: claimed } = await sb
      .from("messages")
      .update({ status: "sending" })
      .eq("id", m.id)
      .eq("status", "queued")
      .select("id");
    if (!claimed?.length) continue;

    if (m.channel === "email") {
      if (!emailSettingsByOrg.has(m.org_id))
        emailSettingsByOrg.set(m.org_id, await loadEmailSettings(sb, m.org_id));
      const emailSettings = emailSettingsByOrg.get(m.org_id);
      if (!emailSettings) continue;
      result[await deliverEmail(sb, m, emailSettings)]++;
      continue;
    }

    // Recheck before Demo simulation OR Live delivery; queued consent can change.
    if (m.party === "candidate" && m.purpose !== "keyword") {
      const { data: app } = await sb.from("applications").select("candidate_id, profile")
        .eq("org_id", m.org_id).eq("id", m.application_id).maybeSingle();
      const { data: candidate } = app?.candidate_id ? await sb.from("candidates").select("sms_opt_in, sms_opted_out_at, consent_source")
        .eq("org_id", m.org_id).eq("id", app.candidate_id).maybeSingle() : { data: null };
      if (!candidateHasTextConsent(candidate, app?.profile)) {
        await sb.from("messages").update({ status: "blocked", scheduled_for: null, error: "Candidate hasn't agreed to texts" }).eq("org_id", m.org_id).eq("id", m.id);
        result.blocked++;
        continue;
      }
    }

    if (m.purpose === "hiring_reminder") {
      const { data: allowed, error } = m.hiring_reminder_id ? await sb.rpc("hiring_reminder_deliverable", { _id: m.hiring_reminder_id, _now: new Date(now).toISOString() }) : { data: false, error: null };
      if (error || !allowed) {
        await sb.from("messages").update({ status: "blocked", error: "Reminder preference, assignment, mode or texting window changed" }).eq("id", m.id);
        result.blocked++; continue;
      }
    }
    if (m.purpose === "recruiter_reply_alert") {
      const { data: app } = await sb.from("applications").select("assigned_recruiter,archived_at").eq("org_id", m.org_id).eq("id", m.application_id).maybeSingle();
      const { data: member } = app?.assigned_recruiter ? await sb.from("org_members").select("phone").eq("org_id", m.org_id).eq("user_id", app.assigned_recruiter).maybeSingle() : { data: null };
      const { data: allowed } = app?.assigned_recruiter ? await sb.rpc("can_access_application", { _app: m.application_id, _uid: app.assigned_recruiter }) : { data: false };
      if (!app || app.archived_at || !allowed || !member || toE164(member.phone) !== m.to_phone) {
        await sb.from("messages").update({ status: "blocked", error: "Recruiter assignment or access changed" }).eq("id", m.id);
        result.blocked++; continue;
      }
    }
    if (m.application_id && automatedText(m.purpose)) {
      const { data: app, error } = await sb.from("applications").select("ai_paused_at, needs_attention")
        .eq("id", m.application_id).eq("org_id", m.org_id).maybeSingle();
      if (error || !app || humanOwnsTexts(app)) {
        await sb.from("messages").update({ status: "blocked", error: "A team member is handling these texts" }).eq("id", m.id);
        result.blocked++;
        continue;
      }
    }

    if (m.purpose !== "keyword" && m.to_phone) {
      const { data: out } = await sb
        .from("sms_opt_outs")
        .select("id")
        .eq("org_id", m.org_id)
        .eq("phone", m.to_phone)
        .maybeSingle();
      if (out) {
        await sb
          .from("messages")
          .update({ status: "blocked", error: "This number replied STOP" })
          .eq("id", m.id);
        result.blocked++;
        continue;
      }
    }

    if (!settingsByOrg.has(m.org_id)) settingsByOrg.set(m.org_id, await loadSettings(sb, m.org_id));
    const settings = settingsByOrg.get(m.org_id);
    if (!settings) continue;
    const sentAt = new Date().toISOString();
    const { data: privacyApp } = await sb.from("applications").select("full_name").eq("org_id", m.org_id).eq("id", m.application_id).maybeSingle();
    const safeBody = m.party === "candidate" ? m.body : smsPrivacy(m.body, smsLink(m.application_id), privacyApp ? [privacyApp.full_name] : []);
    if (safeBody !== m.body) await sb.from("messages").update({ body: safeBody }).eq("id", m.id);

    if (settings.mode !== "live") {
      await sb
        .from("messages")
        .update({ status: "simulated", provider: "practice", sent_at: sentAt })
        .eq("id", m.id);
      result.simulated++;
      continue;
    }
    if (!twilioConfigured() || !m.from_phone || !m.to_phone) {
      const error = !twilioConfigured()
        ? "Texting provider isn't connected yet"
        : !m.from_phone
          ? "This store has no texting number"
          : "No valid mobile number";
      await sb.from("messages").update({ status: "failed", error }).eq("id", m.id);
      result.failed++;
      continue;
    }
    try {
      const { providerMessageId } = await sendTwilio({
        to: m.to_phone,
        from: m.from_phone,
        body: safeBody,
        statusCallback: opts.statusCallback,
      });
      await sb
        .from("messages")
        .update({
          status: "sent",
          provider: "twilio",
          provider_message_id: providerMessageId,
          sent_at: sentAt,
        })
        .eq("id", m.id);
      result.sent++;
    } catch (e) {
      // Twilio already blocks this number (it replied STOP at some point): record the
      // opt-out here too, so the app shows it and stops queueing texts to it.
      if (e instanceof TwilioError && e.code === TWILIO_UNSUBSCRIBED) {
        await recordCarrierOptOut(sb, m);
        await sb
          .from("messages")
          .update({ status: "blocked", provider: "twilio", error: "This number replied STOP" })
          .eq("id", m.id);
        result.blocked++;
        continue;
      }
      await sb
        .from("messages")
        .update({ status: "failed", provider: "twilio", error: (e as Error).message })
        .eq("id", m.id);
      result.failed++;
    }
  }
  return result;
}

/**
 * STOP / START / HELP from a phone. Needs the admin client: opt-outs are server-only.
 * Records the opt-out for the whole dealer group and updates the candidate's consent.
 */
export async function applyKeyword(
  admin: DB,
  input: {
    orgId: string;
    phone: string;
    keyword: Keyword;
    candidateId?: string | null;
    source: string;
  },
) {
  const nowIso = new Date().toISOString();
  if (input.keyword === "stop") {
    await admin
      .from("sms_opt_outs")
      .upsert(
        { org_id: input.orgId, phone: input.phone, source: input.source, opted_out_at: nowIso },
        { onConflict: "org_id,phone" },
      );
    if (input.candidateId)
      await admin
        .from("candidates")
        .update({ sms_opt_in: false, sms_opted_out_at: nowIso })
        .eq("id", input.candidateId);
  } else if (input.keyword === "start") {
    await admin.from("sms_opt_outs").delete().eq("org_id", input.orgId).eq("phone", input.phone);
    if (input.candidateId)
      await admin
        .from("candidates")
        .update({
          sms_opt_in: true,
          sms_opt_in_at: nowIso,
          sms_opted_out_at: null,
          consent_source: `sms_start:${input.source}`,
        })
        .eq("id", input.candidateId);
  }
}

/**
 * Twilio says this number opted out (error 21610). Records it like a STOP for the group,
 * and turns off the candidate's consent when it's the applicant's own number.
 */
export async function recordCarrierOptOut(
  admin: DB,
  m: { org_id: string; application_id: string | null; to_phone: string | null },
) {
  if (!m.to_phone) return;
  const { data: app } = m.application_id
    ? await admin
        .from("applications")
        .select("phone, candidate_id")
        .eq("id", m.application_id)
        .maybeSingle()
    : { data: null };
  await applyKeyword(admin, {
    orgId: m.org_id,
    phone: m.to_phone,
    keyword: "stop",
    candidateId: app && toE164(app.phone) === m.to_phone ? app.candidate_id : null,
    source: "carrier",
  });
  if (m.application_id)
    await admin.from("application_events").insert({
      org_id: m.org_id,
      application_id: m.application_id,
      kind: "texting",
      message: "The phone company reports this number opted out of texts (STOP)",
    });
}

export { keywordReply };
