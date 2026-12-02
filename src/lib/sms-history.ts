export type SmsIdentity = { direction: string; party: string; purpose: string | null; sender_name?: string | null };
export function smsSender(m: SmsIdentity, assistant: string, manager = "Hiring manager", candidate = "Candidate") {
  return m.sender_name || (m.direction === "out" ? m.purpose === "staff_reply" ? "Staff member" : assistant : m.party === "manager" ? manager : candidate);
}