import { isHumanRequest } from "@/lib/ai-notice";
import { humanOwnsTexts } from "@/lib/texting-lifecycle";

export function replyAlertReason(body: string, app: { ai_paused_at?: string | null; needs_attention?: string | null }, handoff?: string | null) {
  if (handoff) return handoff;
  if (isHumanRequest(body)) return "Asked for a person";
  if (/\b(pay|salary|compensation|commission|wage|wages|paycheck|hourly rate|how much)\b/i.test(body)) return "Asked about pay";
  if (humanOwnsTexts(app)) return "Replied while staff is handling the conversation";
  return null;
}

export function inboxCount(rows: { unread_count: number }[]) {
  return rows.reduce((n, r) => n + Number(r.unread_count), 0);
}