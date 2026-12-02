/**
 * HR approval for offers and hires. When a group turns on "Offers and hires need HR approval"
 * (Settings > Applicant routing, saved as messaging_settings.automations.approvals.offers),
 * managers can't move someone to Offer Pending or Hired, or send an offer letter, until HR
 * approves. The database enforces it (guard_hr_approval trigger, migration 0087); approvals are
 * 'offer_approved' timeline events that only HR can add and nobody can change or remove.
 * Pure, tested.
 */
import { z } from "zod";

export const APPROVAL_REQUESTED_KIND = "offer_approval_requested";
export const APPROVED_KIND = "offer_approved";
/** Stages the database guards when approval is on. */
export const GUARDED_STAGES = ["offer", "hired"] as const;
/** Stages where asking for approval makes sense. */
export const APPROVAL_STAGES = ["screening", "interview", "interview_complete", "offer"] as const;

export const approvalsSchema = z.object({ offers: z.boolean().optional() });
export type Approvals = z.infer<typeof approvalsSchema>;

export function approvalsFrom(automations: unknown): Approvals {
  const raw = automations && typeof automations === "object" ? (automations as Record<string, unknown>)["approvals"] : undefined;
  const r = approvalsSchema.safeParse(raw ?? {});
  return r.success ? r.data : {};
}
export const offersNeedApproval = (a: Approvals) => a.offers === true;

export type ApprovalState = "off" | "needed" | "requested" | "approved";

/** Where an applicant stands, from their timeline. */
export function approvalState(required: boolean, events: { kind: string }[]): ApprovalState {
  if (events.some((e) => e.kind === APPROVED_KIND)) return "approved";
  if (!required) return "off";
  return events.some((e) => e.kind === APPROVAL_REQUESTED_KIND) ? "requested" : "needed";
}

/** True when this person can't move the applicant to `status` yet (mirrors the database guard). */
export function blockedByApproval(status: string, state: ApprovalState, isHr: boolean) {
  return !isHr && (state === "needed" || state === "requested") && (GUARDED_STAGES as readonly string[]).includes(status);
}

export const approvalRequestEvent = (by?: string | null) => `Asked HR to approve an offer${by?.trim() ? ` (${by.trim()})` : ""}.`;
export const approvedEvent = (by?: string | null) => `HR approved an offer${by?.trim() ? ` (${by.trim()})` : ""}.`;
export const approvalRequestAlert = (applicant: string, job: string, store: string) =>
  `Offer approval requested: ${applicant.trim() || "An applicant"}, ${job.trim() || "an open role"}${store.trim() ? ` at ${store.trim()}` : ""}.`;
export const approvedAlert = (applicant: string, job: string) =>
  `HR approved an offer for ${applicant.trim() || "your applicant"} (${job.trim() || "an open role"}). You can send it now.`;

/** Departments (job divisions) a GM or hiring manager can be limited to. Empty = all. */
export const DIVISION_ROLES = ["dealer_manager", "hiring_manager"] as const;
export function divisionsSummary(divisions: string[] | null | undefined, label: (v: string) => string) {
  if (!divisions?.length) return "All departments";
  return divisions.map(label).join(", ");
}
/** Toggle one department; turning all of them on means "all" (saved as empty). */
export function toggleDivision(current: string[] | null | undefined, value: string, all: readonly string[]): string[] | null {
  const set = new Set(current?.length ? current : all);
  if (set.has(value)) set.delete(value);
  else set.add(value);
  const next = all.filter((v) => set.has(v));
  if (next.length === 0) return current?.length ? current : null; // never leave someone with nothing
  return next.length === all.length ? null : next;
}
