export const NUDGE_LIMIT = 3;
export const SNOOZE_MS = 24 * 60 * 60 * 1000;
export const NUDGE_HOURS = { noContact: 96, upcomingInterview: 24, missingFeedback: 48, pendingOffer: 120, newApplicant: 24 };
export type Nudge = { id: string; message: string; nudge_type: string; application_ids: string[]; interview_ids: string[] };
export function nudgeText(kind: string) {
  return kind === "offer_pending" ? "Hi {name}, we're checking in on your pending offer. Do you have any questions?"
    : "Hi {name}, thanks for your interest in joining us. Are you still available to talk about the role?";
}
export function nudgeVisible(status: string, active: boolean, snoozeUntil: string | null, now: number) {
  return active && (status === "new" || (status === "snoozed" && !!snoozeUntil && Date.parse(snoozeUntil) <= now));
}