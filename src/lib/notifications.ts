/** In-app alerts: wording and who gets them. Pure, tested. */
import type { Automations } from "@/lib/automations";
import type { WantsPersonMode } from "@/lib/routing";

export type Member = { id: string; user_id: string; role: string; email: string | null };
export type Scope = { member_id: string; dealership_id: string | null; region_id: string | null };

export const wantsPersonMessage = (applicant: string, store: string) =>
  `${applicant.trim() || "An applicant"} wants to talk with a person — ${store.trim() || "your store"}.`;

/** Email alerts for "wants a person" are off unless the group turns them on. */
export const humanAlertEmailOn = (a: Automations) => a.humanAlert?.email === true;

/**
 * Who gets the "wants a person" alert. HR picks on Settings > Applicant routing:
 * - store (default): the job's hiring manager / escalation contact if they can see the store,
 *   else hiring managers and GMs assigned to the store (directly or via its region); if none,
 *   the group's recruiters (HR); if none of those, group admins.
 * - recruiter: the applicant's recruiter; else recruiters assigned to the store; else all
 *   recruiters; else group admins.
 * - both: everyone from the two lists above.
 */
export function wantsPersonRecipients(
  members: Member[],
  scopes: Scope[],
  store: { id: string; region_id: string | null },
  assignedUserIds: string[] = [],
  opts: { mode?: WantsPersonMode; recruiterIds?: string[] } = {},
): Member[] {
  const covers = (m: Member) =>
    scopes.some(
      (s) => s.member_id === m.id && (s.dealership_id === store.id || (!!store.region_id && s.region_id === store.region_id)),
    );
  const hrFallback = () => {
    const hr = members.filter((m) => m.role === "recruiter");
    if (hr.length) return hr;
    return members.filter((m) => m.role === "group_admin");
  };
  const storeList = () => {
    const local = members.filter((m) => (m.role === "hiring_manager" || m.role === "dealer_manager") && covers(m));
    const assigned = members.filter((m) => assignedUserIds.includes(m.user_id) &&
      (["group_admin", "recruiter"].includes(m.role) || covers(m)));
    if (assigned.length) return assigned;
    if (local.length) return local;
    return hrFallback();
  };
  const recruiterList = () => {
    const mine = members.filter((m) => (opts.recruiterIds ?? []).includes(m.user_id) &&
      (["group_admin", "recruiter"].includes(m.role) || covers(m)));
    if (mine.length) return mine;
    const local = members.filter((m) => m.role === "recruiter" && covers(m));
    if (local.length) return local;
    return hrFallback();
  };
  const mode = opts.mode ?? "store";
  if (mode === "recruiter") return dedupe(recruiterList());
  if (mode === "both") return dedupe([...storeList(), ...recruiterList()]);
  return dedupe(storeList());
}

function dedupe(ms: Member[]) {
  const seen = new Set<string>();
  return ms.filter((m) => (seen.has(m.user_id) ? false : (seen.add(m.user_id), true)));
}
