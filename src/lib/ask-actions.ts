/**
 * Changes Ask can propose. Ask never saves on its own: the AI proposes these, the person sees a
 * confirm card, and only a tap on Confirm runs them (as that person, through store access rules).
 */
import { z } from "zod";
import { STATUSES, STATUS_LABEL, isRejection, type AppStatus } from "@/lib/jobs";

const base = { appId: z.string().uuid(), name: z.string().trim().min(1).max(120) };

export const askActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("note"), ...base, text: z.string().trim().min(1).max(2000) }),
  z.object({ kind: z.literal("stage"), ...base, to: z.enum(STATUSES) }),
  z.object({ kind: z.literal("text"), ...base, text: z.string().trim().min(1).max(600) }),
  z.object({ kind: z.literal("rating"), ...base, rating: z.number().int().min(1).max(5) }),
  z.object({ kind: z.literal("interview"), ...base, startsAt: z.string().datetime(), timeZone: z.string().min(1).max(64) }),
  z.object({
    kind: z.literal("feedback"),
    ...base,
    interviewId: z.string().uuid(),
    rating: z.number().int().min(1).max(5).nullable(),
    recommendation: z.enum(["hire", "maybe", "pass"]).nullable(),
    notes: z.string().trim().max(2000),
  }),
]);
export type AskAction = z.infer<typeof askActionSchema>;
export type SavedAskAction = AskAction & { actionId: string; description: string };
export const askActionsSchema = z.array(askActionSchema).min(1).max(10);

/** "#update @Sam ..." (any case, anywhere at the start). */
export function isUpdateCommand(text: string): boolean {
  return /^\s*#update\b/i.test(text);
}

/** Only the first "@Name" mentions picked from the list are trusted; returns their ids. */
export function mentionedIds(text: string, picked: { id: string; name: string }[]): { id: string; name: string }[] {
  return picked.filter((p) => text.includes(`@${p.name}`));
}

/** A rejection-type stage (Not selected, Does not qualify, Do not hire) needs an extra "I'm sure". */
export function needsRejectConfirm(actions: AskAction[]): boolean {
  return actions.some((a) => a.kind === "stage" && isRejection(a.to));
}

/** One plain line per action for the confirm card. */
export function describeAction(a: AskAction): string {
  if (a.kind === "note") return `Add a note to ${a.name}: "${a.text}"`;
  if (a.kind === "stage") return `Move ${a.name} to ${STATUS_LABEL[a.to as AppStatus]}`;
  if (a.kind === "text") return `Text ${a.name}: "${a.text}"`;
  if (a.kind === "rating") return `Set ${a.name}'s applicant rating to ${a.rating}/5`;
  if (a.kind === "interview") return `Schedule ${a.name} for ${new Date(a.startsAt).toLocaleString("en-US", { timeZone: a.timeZone, dateStyle: "medium", timeStyle: "short" })} (${a.timeZone})`;
  const bits = [
    a.rating != null && `${a.rating}/5`,
    a.recommendation && a.recommendation.charAt(0).toUpperCase() + a.recommendation.slice(1),
    a.notes && `"${a.notes}"`,
  ].filter(Boolean);
  return `Save your interview feedback for ${a.name}: ${bits.join(" · ") || "no details"}`;
}
