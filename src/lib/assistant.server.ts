import type { SupabaseClient } from "@supabase/supabase-js";
import { isHumanRequest, WANTS_PERSON } from "@/lib/ai-notice";
import { replyAlertReason } from "@/lib/reply-inbox";
import { alertApplicantReply } from "@/lib/reply-inbox.server";
import { CONVERSATION_FLAG_REASONS, FLAG_PROMPT } from "@/lib/conversation-flags";
import { recordConversationFlags } from "@/lib/conversation-flags.server";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { canAiBook, humanOwnsTexts, progressAfterReply, textingProgress } from "@/lib/texting-lifecycle";
import { statusEventRows } from "@/lib/status-log";
import { isOptOutRequest, keywordOf, toE164 } from "@/lib/messaging/core";
import { handleManagerShortReply } from "@/lib/workflows/replies.server";
import { answersForAi, parseQuestions } from "@/lib/questions";
import {
  applyKeyword,
  deliverDue,
  keywordReply,
  loadSettings,
  managerContact,
  queueText,
  type Party,
} from "@/lib/messaging/outbox.server";

import { assistantRules, assistantSettings, parseAutomations } from "@/lib/automations";
import {
  CANDIDATE_STYLE,
  firstName,
  managerPrivacy,
  profileUrl,
  scrubPii,
  threadHistory,
  withInbound,
  type ChatMsg,
} from "@/lib/assistant-style";
type DB = SupabaseClient<Database>;

// ---------------------------------------------------------------------------
// AI provider: Lovable AI by default; Claude when a group switches its AI provider
// to "anthropic" and ANTHROPIC_API_KEY is set. Falls back to Lovable otherwise.
// ---------------------------------------------------------------------------

const GATEWAY = "https://ai.gateway.lovable.dev";
const LOVABLE_MODEL = "openai/gpt-6-astra";
const LOVABLE_OPTS = {
  openai: {
    store: false,
    forceReasoning: true,
    reasoningEffort: "low",
    reasoningSummary: "auto",
    include: ["reasoning.encrypted_content"],
  },
} as any;

export function friendlyAiError(e: any) {
  const status = e?.statusCode ?? e?.lastError?.statusCode ?? e?.status;
  if (status === 402)
    return "Your workspace is out of AI credits. Add more in Settings → Plans & credits.";
  if (status === 429) return "The AI is busy right now. Please try again in a moment.";
  if (status === 403 || status === 401) return "AI access is blocked for this workspace right now.";
  return e?.message && !status
    ? e.message
    : `The AI couldn't finish that (${status ?? "error"}). Please try again.`;
}

export async function lovableProvider(requestFetch?: typeof fetch) {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) throw new Error("AI is not configured.");
  const { createOpenAI } = await import("@ai-sdk/openai");
  return createOpenAI({
    baseURL: `${GATEWAY}/v1`,
    apiKey: key,
    headers: { "Lovable-API-Key": key, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
    ...(requestFetch ? { fetch: requestFetch } : {}),
  });
}
export { LOVABLE_MODEL, LOVABLE_OPTS };

/** Structured reply from Claude via the Messages API, forcing a single tool call. */
async function claudeStructured<T>(
  system: string,
  messages: ChatMsg[],
  schema: object,
  parse: (v: unknown) => T,
) {
  const key = process.env["ANTHROPIC_API_KEY"]!;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env["ANTHROPIC_MODEL"] || "claude-sonnet-5-5",
      max_tokens: 1500,
      system,
      // Claude requires the conversation to start with a user turn.
      messages:
        messages[0]?.role === "assistant"
          ? [{ role: "user", content: "(conversation start)" }, ...messages]
          : messages,
      tools: [{ name: "respond", description: "Your structured reply", input_schema: schema }],
      tool_choice: { type: "tool", name: "respond" },
    }),
  });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok)
    throw Object.assign(new Error(json?.error?.message ?? "Claude error"), { status: res.status });
  const tool = (json.content ?? []).find((c: any) => c.type === "tool_use");
  if (!tool) throw new Error("Claude didn't return a reply.");
  return parse(tool.input);
}

export function usesClaude(aiProvider: string) {
  return aiProvider === "anthropic" && !!process.env["ANTHROPIC_API_KEY"];
}

// ---------------------------------------------------------------------------
// Two-way texting assistant
// ---------------------------------------------------------------------------

const replySchema = z.object({
  reply: z.string(),
  profile_updates: z.object({
    full_name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    years_experience: z.number().nullable(),
    certifications: z.array(z.string()).nullable(),
    availability: z.string().nullable(),
    desired_pay: z.string().nullable(),
    earliest_start: z.string().nullable(),
    has_drivers_license: z.boolean().nullable(),
    other_facts: z.array(z.string()).nullable(),
  }),
  rating: z.number().nullable(),
  new_status: z.enum(["new", "screening", "interview", "offer", "hired", "rejected"]).nullable(),
  interview_start_iso: z.string().nullable(),
  summary: z.string(),
  timeline_note: z.string().nullable(),
  /** Set when a person should take over (the group's hand-off topics). */
  handoff_reason: z.string().nullable(),
  // Every field must be required: OpenAI strict structured output rejects optional keys
  // (a missing "required" entry made every candidate reply fail with a 400).
  screening_consent: z.boolean().nullable(),
  screening_complete: z.boolean(),
  /** Review tags for HR's Conversations page (same AI call, no extra request). */
  flags: z.array(z.enum(CONVERSATION_FLAG_REASONS)),
});
type Reply = z.infer<typeof replySchema>;

const nullable = (type: string | object) =>
  typeof type === "string" ? { type: [type, "null"] } : { anyOf: [type, { type: "null" }] };
/** JSON Schema twin of replySchema for Claude's tool input. */
const replyJsonSchema = {
  type: "object",
  properties: {
    reply: { type: "string" },
    profile_updates: {
      type: "object",
      properties: {
        full_name: nullable("string"),
        email: nullable("string"),
        phone: nullable("string"),
        years_experience: nullable("number"),
        certifications: nullable({ type: "array", items: { type: "string" } }),
        availability: nullable("string"),
        desired_pay: nullable("string"),
        earliest_start: nullable("string"),
        has_drivers_license: nullable("boolean"),
        other_facts: nullable({ type: "array", items: { type: "string" } }),
      },
      required: [
        "full_name",
        "email",
        "phone",
        "years_experience",
        "certifications",
        "availability",
        "desired_pay",
        "earliest_start",
        "has_drivers_license",
        "other_facts",
      ],
    },
    rating: nullable("number"),
    new_status: {
      type: ["string", "null"],
      enum: ["new", "screening", "interview", "offer", "hired", "rejected", null],
    },
    interview_start_iso: nullable("string"),
    summary: { type: "string" },
    timeline_note: nullable("string"),
    handoff_reason: nullable("string"),
    screening_consent: nullable("boolean"),
    screening_complete: { type: "boolean" },
    flags: { type: "array", items: { type: "string", enum: [...CONVERSATION_FLAG_REASONS] } },
  },
  required: [
    "reply",
    "profile_updates",
    "rating",
    "new_status",
    "interview_start_iso",
    "summary",
    "timeline_note",
    "handoff_reason",
    "screening_consent",
    "screening_complete",
    "flags",
  ],
};

export type AssistantInput = {
  applicationId: string;
  party: Party;
  body: string;
  /** Who's acting in the app (null for texts arriving from a phone). */
  actorId: string | null;
  /** Where the message came from: typed in the app for practice, or a real text. */
  source: "practice" | "sms";
  inbound?: { from: string; to: string | null; providerMessageId: string | null };
};

/**
 * Handle one incoming message (practice or real): log it, honor STOP/START/HELP,
 * otherwise ask the AI for a reply, apply profile/stage/interview updates, and put the
 * reply in the outbox. `sb` acts as the signed-in user where there is one (RLS applies);
 * `admin` is used only for opt-outs and delivery, which are server-only.
 */
export async function runAssistant(sb: DB, admin: DB, data: AssistantInput) {
  const { data: app, error } = await sb
    .from("applications")
    .select("*")
    .eq("id", data.applicationId)
    .single();
  if (error || !app) throw new Error("Applicant not found.");
  // Fail closed before recording even keywords or invoking any workflow/AI.
  if (data.source === "practice") {
    const { data: mode, error: modeError } = await sb.from("messaging_settings").select("mode").eq("org_id", app.org_id).maybeSingle();
    if (modeError || mode?.mode !== "practice") throw new Error("Practice texts are available only when this organization is in Demo.");
  }
  const [{ data: job }, { data: store }, { data: history }, { data: interviews }, settings] =
    await Promise.all([
      sb
        .from("jobs")
        .select("title, description, hiring_manager, hiring_manager_phone, questions")
        .eq("id", app.job_id)
        .single(),
      sb
        .from("dealerships")
        .select("name, address, assistant_name, manager_name, manager_phone, timezone, sms_number")
        .eq("id", app.dealership_id)
        .single(),
      sb
        .from("messages")
        .select("party, direction, body, created_at, status, purpose")
        .eq("application_id", app.id)
        .order("created_at", { ascending: false })
        .limit(80),
      sb
        .from("interviews")
        .select("starts_at, status")
        .eq("application_id", app.id)
        .eq("status", "scheduled"),
      loadSettings(sb, app.org_id),
    ]);
  const tz = store?.timezone || "America/Chicago";
  const manager = store
    ? managerContact(store, job ?? null)
    : { name: "the hiring manager", phone: null };
  const senderPhone =
    toE164(data.inbound?.from) ?? (data.party === "candidate" ? toE164(app.phone) : manager.phone);

  const { data: inboundId, error: inboundError } = await admin.rpc("save_applicant_inbound", {
    _org: app.org_id, _app: app.id, _party: data.party, _channel: "sms", _body: data.body,
    _source: data.source === "practice" ? "practice" : "reply", _provider_id: data.inbound?.providerMessageId ?? "",
    _from: senderPhone ?? "", _to: toE164(data.inbound?.to ?? store?.sms_number) ?? "",
    _sender: data.party === "candidate" ? app.full_name : manager.name ?? "Hiring manager",
  });
  if (inboundError) throw new Error("Couldn't save the incoming reply.");
  if (!inboundId) return { reply: "", keyword: null, changed: [] as string[], status: null, interviewAt: null, delivery: "duplicate" };
  const alertReason = data.party === "candidate" ? replyAlertReason(data.body, app) : null;
  if (alertReason) {
    try { await alertApplicantReply(admin, app.id, inboundId, alertReason); }
    catch { console.error("Recruiter reply alert needs review", inboundId); }
  }

  // "Please stop texting me" is an opt-out too, but Twilio doesn't catch it, so the
  // confirmation comes from us (it's the one text allowed after an opt-out).
  if (!keywordOf(data.body) && isOptOutRequest(data.body)) {
    if (senderPhone)
      await applyKeyword(admin, {
        orgId: app.org_id,
        phone: senderPhone,
        keyword: "stop",
        candidateId: data.party === "candidate" ? app.candidate_id : null,
        source: `${data.source}_request`,
      });
    const reply = keywordReply("stop", store?.name ?? "Hiring team");
    const row = await queueText(sb, {
      applicationId: app.id,
      party: data.party,
      body: reply,
      purpose: "keyword",
      to: senderPhone,
      isKeywordReply: true,
    });
    await admin.from("application_events").insert({
      org_id: app.org_id,
      application_id: app.id,
      kind: "texting",
      message: `${data.party === "candidate" ? "Candidate" : "Hiring manager"} asked to stop texts`,
    });
    if (row.status === "queued") await deliverDue(admin, { ids: [row.id] });
    return {
      reply,
      keyword: "stop" as const,
      changed: [] as string[],
      status: null,
      interviewAt: null,
      delivery: row.status,
    };
  }

  // "HUMAN": stop the assistant and automated messages, flag for a person, tell staff in the app.
  if (data.party === "candidate" && isHumanRequest(data.body)) {
    if (!humanOwnsTexts(app)) {
      const acknowledgment = await queueText(sb, { applicationId: app.id, party: "candidate", purpose: "assistant_reply", body: `Got it! I've let our hiring team${store?.name ? ` at ${store.name}` : ""} know you'd like to talk to a person. They respond during normal business hours, and it may take a little time, so thanks for your patience. Reply STOP to opt out.` });
      if (acknowledgment.status === "queued") await deliverDue(admin, { ids: [acknowledgment.id] });
    }
    await admin
      .from("applications")
      .update({ ai_paused_at: app.ai_paused_at ?? new Date().toISOString(), needs_attention: WANTS_PERSON })
      .eq("id", app.id);
    await admin.from("application_events").insert({
      org_id: app.org_id,
      application_id: app.id,
      kind: "texting",
      message: `Candidate replied HUMAN and wants a person. ${manager.name} should follow up.`,
    });
    await recordConversationFlags(admin, app.org_id, app.id, inboundId, ["asked_person"]);
    return { reply: "", keyword: null, changed: [] as string[], status: null, interviewAt: null, delivery: "paused" };
  }

  // Carrier keywords never reach the AI.
  const keyword = keywordOf(data.body);
  if (keyword) {
    if (senderPhone)
      await applyKeyword(admin, {
        orgId: app.org_id,
        phone: senderPhone,
        keyword,
        candidateId: data.party === "candidate" ? app.candidate_id : null,
        source: data.source,
      });
    const reply = keywordReply(keyword, store?.name ?? "Hiring team");
    // On real texts Twilio already answers STOP/START/HELP itself; a second reply would
    // be a duplicate (and texts to a number that just said STOP are refused anyway).
    const carrierReplies = data.source === "sms" && settings.mode === "live";
    const row = carrierReplies
      ? null
      : await queueText(sb, {
          applicationId: app.id,
          party: data.party,
          body: reply,
          purpose: "keyword",
          to: senderPhone,
          isKeywordReply: true,
        });
    await admin.from("application_events").insert({
      org_id: app.org_id,
      application_id: app.id,
      kind: "texting",
      message: `${data.party === "candidate" ? "Candidate" : "Hiring manager"} replied ${keyword.toUpperCase()}`,
    });
    if (row?.status === "queued") await deliverDue(admin, { ids: [row.id] });
    return {
      reply,
      keyword,
      changed: [] as string[],
      status: null,
      interviewAt: null,
      delivery: row?.status ?? (carrierReplies ? "carrier" : null),
    };
  }

  // "1"/"2" after a candidate summary and "Y"/"N" after a check-in always mean the same
  // thing, so they're handled here rather than left to the AI.
  if (data.party === "manager") {
    const handled = await handleManagerShortReply(sb, admin, {
      app,
      storeName: store?.name ?? "the dealership",
      jobTitle: job?.title ?? "the role",
      timeZone: tz,
      body: data.body,
      replyTo: senderPhone,
    });
    if (handled) return handled;
    if (["1", "2"].includes(data.body.trim())) {
      return { reply: "", keyword: null, changed: [] as string[], status: null, interviewAt: null, delivery: "paused" };
    }
  }

  if (humanOwnsTexts(app) || ["hired", "offer", "rejected", "unqualified", "do_not_hire", "other_location"].includes(app.status)) {
    if (data.party === "candidate" && !app.needs_attention)
      await admin.from("applications").update({ needs_attention: "New text while the assistant is paused" }).eq("id", app.id).eq("org_id", app.org_id);
    return { reply: "", keyword: null, changed: [] as string[], status: null, interviewAt: null, delivery: "paused" };
  }

  const auto = parseAutomations(settings.automations);
  const rules = assistantSettings(auto);
  // A person has taken over this conversation: keep the text, don't answer it.
  if (humanOwnsTexts(app)) {
    if (!app.needs_attention)
      await admin.from("applications").update({ needs_attention: "New text while the assistant is paused" }).eq("id", app.id);
    return { reply: "", keyword: null, changed: [] as string[], status: null, interviewAt: null, delivery: "paused" };
  }
  // Real open interview times (store hours, existing bookings, managers' calendars).
  let offered: { iso: string; ms: number; label: string }[] = [];
  let bookingUrl = "";
  let interviewMinutes = 30;
  if (data.party === "candidate" && app.status === "interview") {
    try {
      const { loadBooking, bookingLink } = await import("@/lib/booking.functions");
      const { slotLabel } = await import("@/lib/booking");
      const b = await loadBooking(admin, app.id);
      if (b) {
        offered = b.slots.slice(0, 15).map((ms) => ({ iso: new Date(ms).toISOString(), ms, label: slotLabel(ms, b.timeZone) }));
        interviewMinutes = b.minutes;
        bookingUrl = await bookingLink(app.id);
      }
    } catch {
      /* without open times the assistant falls back to sending the link or asking */
    }
  }
  const assistant = store?.assistant_name ?? "Your HR assistant";
  const questions = parseQuestions(job?.questions);
  const screening = questions.length
    ? answersForAi(questions, (app.answers ?? {}) as Record<string, string>)
    : "";
  const progress = textingProgress(app.profile);
  const flowInstruction = data.party === "candidate" && app.status !== "interview"
    ? progress.consent === null
      ? "Ask permission for a few more questions; do not screen yet. Set screening_consent true ONLY for explicit agreement to screening in this message, false for a refusal, null if unclear. After agreement, ask the first unanswered screening question. screening_complete must be false."
      : progress.consent === false
        ? "The applicant declined more questions. Do not screen, rate or schedule. Acknowledge and hand off to a person."
        : progress.screened
          ? "Screening is finished. Wait for the hiring team's decision. Do not offer interview times or a booking link."
          : "Screen one unanswered job-related question at a time. Return screening_complete true only when all relevant screening topics are answered, otherwise false. Return screening_consent null because permission was already recorded. Do not offer interview times or a booking link."
    : "Staff approved the interview. Help select a real open time; never claim booking succeeded before it is saved.";
  const now = new Date().toISOString();
  const { appBaseUrl } = await import("@/lib/email/provider.server");
  const { SITE_URL } = await import("@/lib/site");
  const profileLink = profileUrl(appBaseUrl() || SITE_URL, app.id);
  const system = `You are ${assistant}, the AI HR assistant for ${store?.name ?? "the dealership"}. You text by SMS, so keep replies under 320 characters.
${assistantRules(auto, data.party)}
${data.party === "candidate" ? flowInstruction : "Never hire, reject or offer via AI output; manager interview/pass decisions use the fixed decision replies."}

${data.party === "candidate" ? CANDIDATE_STYLE : managerPrivacy(firstName(app.full_name), profileLink)}
You are talking ONLY about this one applicant: ${app.full_name} (application ${app.id}) for ${job?.title ?? "an open role"}. Never mention or confuse any other applicant.
SMS privacy: never include applicant phone numbers, email, home address, date of birth, SSN, driver's license details, pay history, salary expectations, resume contents or internal notes in replies. Use first name and last initial only. Applicant replies must only cover their own application, job and interview.
Right now you are texting with the ${data.party === "candidate" ? `CANDIDATE (${app.full_name})` : `HIRING MANAGER (${manager.name})`}.
${
  data.party === "candidate"
    ? `Keep them engaged. Follow the screening list above.
Interviews: ${app.status !== "interview" ? "Not approved: never offer times, send a booking link or promise an interview." :
        offered.length
          ? `only offer times from this list of open slots (store local time; value in brackets is for interview_start_iso):\n${offered.map((o) => `- ${o.label} [${o.iso}]`).join("\n")}\nNever suggest any other time.${bookingUrl ? ` If none of these work, send this link so they can see every open time: ${bookingUrl}` : ""}`
          : bookingUrl
            ? `send this link so they can pick an open time: ${bookingUrl}. Don't suggest specific times yourself.`
            : "ask which days and times work, and say the team will confirm."
      }`
    : 'Keep the manager accountable: summarize where the candidate stands, ask for decisions (interview? move forward? pass?), and offer specific interview times. Follow their instructions about stage changes and scheduling. A reply of "1" means interview, "2" means pass.'
}
Current time (UTC): ${now}. Store time zone: ${tz}.
Current stage: ${app.status}.${app.ai_summary ? ` Summary so far (covers both the candidate and manager conversations): ${app.ai_summary}` : ""} Profile so far: ${JSON.stringify(app.profile)}. Notes: ${app.notes ?? ""}.${screening ? `\nThe applicant already answered these on the application (don't ask them again; if a requirement wasn't met, don't argue it, just pass it on to the hiring team):\n${screening}` : ""}
Scheduled interviews: ${JSON.stringify(interviews ?? [])}.
Job description: ${(job?.description ?? "").slice(0, 2000)}

Return:
- reply: your next text message to this person.
- profile_updates: only facts newly learned from THIS message, else null for each.
- rating: 1-5 fit rating if you now have enough info, else null.
- new_status: always null. Status changes are owned by the workflow and the hiring team, never the AI.
- screening_consent: true only for explicit permission to ask additional questions, false for refusal, otherwise null.
- screening_complete: true only when all relevant job screening topics have been answered, never on the first permission reply.
- interview_start_iso: ISO 8601 with offset ONLY when both a specific date+time is agreed/instructed for an interview. Else null.
- summary: one-paragraph running summary of this applicant for the hiring team.
- timeline_note: a short note for the timeline if something important happened, else null.
- handoff_reason: ${data.party === "candidate" ? "a short reason (under 80 characters) when this needs a person per the hand-off rules, else null" : "always null"}.
- flags: ${data.party === "candidate" ? FLAG_PROMPT : "always []"}.`;
  // Only this person's conversation; the summary above carries what happened in the other one.
  const msgs: ChatMsg[] = withInbound(threadHistory([...(history ?? [])].reverse(), data.party), data.body);

  let out: Reply;
  try {
    if (usesClaude(settings.ai_provider)) {
      out = await claudeStructured(system, msgs, replyJsonSchema, (v) => replySchema.parse(v));
    } else {
      const { streamText, Output } = await import("ai");
      const p = await lovableProvider();
      const result = streamText({
        model: p.responses(LOVABLE_MODEL) as any,
        system,
        messages: msgs,
        output: Output.object({ schema: replySchema }),
        providerOptions: LOVABLE_OPTS,
      });
      out = (await result.output) as Reply;
    }
  } catch (e) {
    throw new Error(friendlyAiError(e));
  }

  // Staff may have taken over while the AI was thinking: discard its result.
  const { data: current, error: currentError } = await admin.from("applications")
    .select("ai_paused_at, needs_attention, status").eq("id", app.id).eq("org_id", app.org_id).single();
  if (currentError || !current) throw new Error("Couldn't check who is handling these texts.");
  if (humanOwnsTexts(current))
    return { reply: "", keyword: null, changed: [] as string[], status: null, interviewAt: null, delivery: "paused" };

  // Apply updates
  const u = out.profile_updates;
  const profile: any = { ...(app.profile as any) };
  if (data.party === "candidate" && app.status !== "interview") {
    const next = progressAfterReply(progress, out.screening_consent, out.screening_complete);
    profile.texting_screening_consent = next.consent;
    profile.texting_screening_complete = next.screened;
    if (next.consent === false) {
      out.reply = "No problem. I'll let the hiring team know you'd prefer to continue with a person.";
      out.handoff_reason = "Declined additional screening questions";
    } else if (next.consent === null) {
      out.reply = "Is it okay if I ask a few more questions about your application?";
    }
    // The final screening reply carries a verified employer pitch, not an interview offer.
    if (next.screened && !progress.pitched) {
      out.reply = rules.facts
        ? `Thanks for answering! About working at ${store?.name ?? "our dealership"}: ${rules.facts.replace(/\s+/g, " ").slice(0, 120)} I'll share your answers with the hiring manager for review.`
        : `Thanks for answering! I'll share your answers with the hiring manager at ${store?.name ?? "our dealership"}. The team can tell you more about working here and the role.`;
      profile.texting_pitch_shared = true;
    }
  }
  const changed: string[] = [];
  for (const k of [
    "years_experience",
    "certifications",
    "availability",
    "desired_pay",
    "earliest_start",
    "has_drivers_license",
  ] as const) {
    const v = (u as any)[k];
    if (v !== null && v !== undefined && JSON.stringify(v) !== JSON.stringify(profile[k])) {
      profile[k] = v;
      changed.push(k.replace(/_/g, " "));
    }
  }
  if (u.other_facts?.length)
    profile.facts = [...new Set([...(profile.facts ?? []), ...u.other_facts])];
  const patch: any = { profile, ai_summary: out.summary };
  if (u.full_name && data.party === "candidate") patch.full_name = u.full_name;
  if (u.email) patch.email = u.email;
  if (u.phone) patch.phone = u.phone;
  if (out.rating && out.rating >= 1 && out.rating <= 5) patch.rating = Math.round(out.rating);
  let interviewAt: string | null = null;
  // Candidates can only land on a real open slot; managers can set any time.
  const picked = out.interview_start_iso ? Date.parse(out.interview_start_iso) : NaN;
  const allowed = canAiBook(current.status, picked, offered.map(o => o.ms)) && data.party === "candidate";
  if (allowed) {
    interviewAt = new Date(picked).toISOString();
    const dup = (interviews ?? []).some(
      (i) => i.starts_at && new Date(i.starts_at).toISOString() === interviewAt,
    );
    if (!dup) {
      const { data: booked, error: bookingError } = await sb.from("interviews").insert({
        org_id: app.org_id,
        application_id: app.id,
        starts_at: interviewAt,
        source: "werkandme",
        created_by: data.actorId,
        location: store?.name ?? null,
        duration_min: interviewMinutes,
      }).select("id").single();
      if (!bookingError && booked) {
        patch.status = "interview";
        const { emailInterviewStaff } = await import("@/lib/email/interview-staff.server");
        await emailInterviewStaff(admin, booked.id);
        const { confirmInterviewTexts } = await import("@/lib/interview-texts.server");
        const { slotLabel } = await import("@/lib/booking");
        try {
          await confirmInterviewTexts(admin, { applicationId: app.id, name: app.full_name,
            store: store?.name ?? "the dealership", when: slotLabel(picked, tz), address: store?.address ?? null,
            job: job?.title ?? "", moved: false, auto });
        } catch (e) { console.error("Interview confirmation texts failed", e); }
        out.reply = "";
      } else {
        interviewAt = null;
        out.reply = "I couldn't save that interview time. Please choose another open time or ask the hiring team for help.";
      }
    }
  }
  if (out.interview_start_iso && !allowed && data.party === "candidate")
    out.reply = current.status === "interview"
      ? `That time isn't available.${bookingUrl ? ` Pick an open time here: ${bookingUrl}` : " The hiring team will help you find a time."}`
      : "The hiring team is still reviewing your application. I'll let you know when they approve an interview.";
  // AI fit informs staff, never hiring decisions or premature interview approval.
  if (!patch.status && current.status === "new" && data.party === "candidate"
    && profile.texting_screening_complete === true && profile.texting_pitch_shared === true)
    patch.status = "screening";
  const handoff = data.party === "candidate" ? out.handoff_reason?.trim().slice(0, 120) || null : null;
  if (handoff) {
    patch.needs_attention = handoff;
    // Send the one acknowledgment through normal consent/STOP/ownership guards,
    // before persisting the pause; no special outbox bypass can be reused later.
    out.reply = "I'll ask the hiring team to follow up with you about that.";
    const ack = await queueText(sb, { applicationId: app.id, party: "candidate", purpose: "assistant_reply", body: out.reply, to: senderPhone });
    if (ack.status === "queued") await deliverDue(admin, { ids: [ack.id] });
    out.reply = "";
    patch.ai_paused_at = new Date().toISOString();
  }
  const { data: updated, error: updateError } = await sb.from("applications").update(patch)
    .eq("id", app.id).is("ai_paused_at", null).select("id").maybeSingle();
  if (updateError) throw new Error("Couldn't save the applicant's screening answers.");
  if (!updated) return { reply: "", keyword: null, changed: [] as string[], status: null, interviewAt: null, delivery: "paused" };
  if (handoff) {
    try { await alertApplicantReply(admin, app.id, inboundId, handoff); }
    catch { console.error("Recruiter handoff alert needs review", inboundId); }
    await admin.from("application_events").insert({
      org_id: app.org_id,
      application_id: app.id,
      kind: "assistant",
      message: `${assistant} handed this conversation to a person: ${handoff}${rules.pauseOnHandoff ? " (assistant paused)" : ""}`,
    });
  }

  if (!handoff && (patch.status === "screening" || current.status === "screening")) {
    const { promptManager } = await import("@/lib/workflows/run.server");
    await promptManager(admin, app.id);
  }

  // Texts to managers never carry an applicant's contact details, whatever the AI wrote.
  if (data.party === "manager") {
    const safe = scrubPii(out.reply);
    if (safe.removed) out.reply = safe.text.includes(profileLink) ? safe.text : `${safe.text} ${profileLink}`;
  }
  const row = out.reply.trim() ? await queueText(sb, {
    applicationId: app.id,
    party: data.party,
    body: out.reply,
    purpose: "assistant_reply",
    to: senderPhone,
  }) : null;
  if (row?.status === "queued" && row.scheduled_for && Date.parse(row.scheduled_for) <= Date.now())
    await deliverDue(admin, { ids: [row.id] });

  if (data.party === "candidate") await recordConversationFlags(admin, app.org_id, app.id, inboundId, handoff ? [...out.flags, "handoff_topic"] : out.flags);

  const notes = [
    changed.length
      ? `${assistant} updated ${changed.join(", ")} from a text with the ${data.party}`
      : null,
    interviewAt
      ? `${assistant} booked an interview for ${new Date(interviewAt).toLocaleString("en-US", { timeZone: tz })}`
      : null,
    out.timeline_note,
  ].filter(Boolean) as string[];
  if (notes.length)
    await sb.from("application_events").insert(
      notes.map((message) => ({
        org_id: app.org_id,
        application_id: app.id,
        kind: "assistant",
        message,
      })),
    );
  if (patch.status && patch.status !== app.status) {
    await sb.from("application_events").insert(statusEventRows(app.org_id, [app.id], patch.status));
  }
  {
    const { emailApplicant } = await import("@/lib/email/applicant.server");
    if (interviewAt) await emailApplicant(admin, app.id, { kind: "interview", startsAt: interviewAt });
    else if (patch.status && patch.status !== app.status)
      await emailApplicant(admin, app.id, patch.status === "interview"
        ? { kind: "interview", startsAt: null }
        : { kind: "status", status: patch.status as import("@/lib/jobs").AppStatus });
  }
  return {
    reply: out.reply,
    keyword: null,
    changed,
    status: (patch.status ?? null) as string | null,
    interviewAt,
    delivery: row?.status ?? null,
  };
}
