import { WANTS_PERSON } from "@/lib/ai-notice";
export type TextingProgress = { consent: boolean | null; screened: boolean; pitched: boolean };
export function textingProgress(profile: unknown): TextingProgress {
  const p = profile && typeof profile === "object" ? profile as Record<string, unknown> : {};
  return { consent: typeof p["texting_screening_consent"] === "boolean" ? p["texting_screening_consent"] : null,
    screened: p["texting_screening_complete"] === true, pitched: p["texting_pitch_shared"] === true };
}
export function humanOwnsTexts(app: { ai_paused_at?: string | null; needs_attention?: string | null }) {
  return !!app.ai_paused_at || app.needs_attention === WANTS_PERSON;
}
/** Explicit staff commands and compliance replies remain usable during takeover. */
export function automatedText(purpose: string | null) {
  return ["assistant_reply", "welcome", "candidate_interview_invite", "candidate_decline", "candidate_interview_booked", "manager_interview_booked", "manager_summary", "manager_nudge", "manager_escalation"].includes(purpose ?? "")
    || !!purpose?.startsWith("interview_reminder_") || !!purpose?.startsWith("waiting_checkin_");
}
/** Preserve manually screened legacy applicants; Penny-managed ones must finish the sequence. */
export function readyForManager(profile: unknown) {
  const p = profile && typeof profile === "object" ? profile as Record<string, unknown> : {};
  if (!("texting_screening_consent" in p)) return true;
  const progress = textingProgress(p);
  return progress.consent === true && progress.screened && progress.pitched;
}
export function canAiBook(status: string, picked: number, offered: number[]) {
  return status === "interview" && Number.isFinite(picked) && offered.includes(picked);
}
export function progressAfterReply(before: TextingProgress, consent: boolean | null | undefined, complete: boolean | undefined) {
  const accepted = before.consent ?? consent ?? null;
  return { ...before, consent: accepted, screened: accepted === true && (before.screened || (before.consent === true && complete === true)) };
}