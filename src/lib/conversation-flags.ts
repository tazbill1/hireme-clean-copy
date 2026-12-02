import { storeDay } from "@/lib/store-dates";

/** Conversation review flags (pure). Keys match the conversation_flags.reason check. */
export const CONVERSATION_FLAG_REASONS = ["pay_benefits", "frustrated", "asked_person", "handoff_topic", "off_topic", "unsure"] as const;
export type FlagReason = (typeof CONVERSATION_FLAG_REASONS)[number];

export const FLAG_LABEL: Record<FlagReason, string> = {
  pay_benefits: "Pay or benefits",
  frustrated: "Frustrated or upset",
  asked_person: "Asked for a person",
  handoff_topic: "Hand-off topic",
  off_topic: "Off-topic or unusual",
  unsure: "Penny unsure",
};

/** Chip colors use semantic tokens only. */
export const FLAG_TONE: Record<FlagReason, string> = {
  pay_benefits: "bg-lime text-navy",
  frustrated: "bg-destructive text-destructive-foreground",
  asked_person: "bg-destructive text-destructive-foreground",
  handoff_topic: "bg-primary text-primary-foreground",
  off_topic: "bg-status-demo text-status-demo-foreground",
  unsure: "bg-sapphire text-primary-foreground",
};

export const FLAG_PROMPT =
  "review tags for the hiring team about the applicant's latest message and your reply; include any that apply, else []: pay_benefits (asks about pay, commission or benefits), frustrated (upset, angry or frustrated), asked_person (wants a real person), handoff_topic (a group hand-off topic), off_topic (unrelated or unusual), unsure (you were not confident your reply was right)";

export function cleanFlags(flags: readonly string[]): FlagReason[] {
  return [...new Set(flags)].filter((f): f is FlagReason => (CONVERSATION_FLAG_REASONS as readonly string[]).includes(f));
}

/** Who hears about a new flag: the assigned recruiter when they can see the applicant, else every HR member (recruiters and group admins) who can. */
export function flagAlertRecipients(assigned: string | null, canSee: (uid: string) => boolean, hr: string[]): string[] {
  if (assigned && canSee(assigned)) return [assigned];
  return [...new Set(hr)].filter(canSee);
}

export function flagAlertMessage(name: string, reasons: FlagReason[]) {
  return `${name}: Penny flagged this conversation (${reasons.map((r) => FLAG_LABEL[r]).join(", ")}). Open Conversations to review.`;
}

/** A proposed line for "Anything else it should know", shown for confirmation, never auto-saved. */
export function suggestedKnowledgeLine(note: string) {
  const t = note.trim().replace(/\s+/g, " ").slice(0, 200);
  return t ? `Correction from the hiring team: ${t}` : "";
}

export function appendKnowledge(current: string, line: string) {
  const c = current.trim();
  return c ? `${c}\n${line}` : line;
}

export type ConversationRow = { full_name: string; store_id: string | null; last_at: string; ai_paused: boolean; needs_attention: string | null; open_flags: string[] };
export type ConversationFilter = { flagged: boolean; needsYou: boolean; paused: boolean; storeId: string; from: string; to: string; showTest: boolean };

export function filterConversations<T extends ConversationRow>(rows: T[], f: ConversationFilter, isTest: (name: string) => boolean, timeZoneFor: (storeId: string | null) => string | null | undefined = () => null): T[] {
  return rows.filter((r) =>
    (f.showTest || !isTest(r.full_name)) &&
    (!f.flagged || r.open_flags.length > 0) &&
    (!f.needsYou || !!r.needs_attention) &&
    (!f.paused || r.ai_paused) &&
    (!f.storeId || r.store_id === f.storeId) &&
    (!f.from || storeDay(r.last_at, timeZoneFor(r.store_id)) >= f.from) &&
    (!f.to || storeDay(r.last_at, timeZoneFor(r.store_id)) <= f.to));
}
