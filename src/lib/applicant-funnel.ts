/** Pure rules for the stacked Applicants funnel (quick filters, duplicates, unseen dots). */
import { isClosed } from "@/lib/jobs";

const DAY = 86400000;

/** No stage update, outbound contact or reply in 3+ days (open stages only), or flagged by the assistant. */
export function needsAttention(
  a: { status: string; status_changed_at: string | null; created_at: string; needs_attention: string | null },
  f: { lastContacted: string | null; lastReply: string | null } | undefined,
  now = Date.now(),
): boolean {
  if (isClosed(a.status)) return false;
  if (a.needs_attention) return true;
  const times = [a.status_changed_at, a.created_at, f?.lastContacted, f?.lastReply].filter(Boolean).map((t) => Date.parse(t as string));
  return Math.max(...times) <= now - 3 * DAY;
}

const NICK: Record<string, string> = {
  mike: "michael", mikey: "michael", bob: "robert", rob: "robert", bobby: "robert", will: "william", bill: "william", billy: "william",
  jim: "james", jimmy: "james", tom: "thomas", tommy: "thomas", dave: "david", chris: "christopher", matt: "matthew", dan: "daniel", danny: "daniel",
  joe: "joseph", joey: "joseph", nick: "nicholas", tony: "anthony", steve: "steven", stephen: "steven", alex: "alexander", sam: "samuel",
  ben: "benjamin", andy: "andrew", drew: "andrew", josh: "joshua", jon: "jonathan", john: "jonathan", johnny: "jonathan", greg: "gregory",
  jeff: "jeffrey", kate: "katherine", katie: "katherine", kathy: "katherine", liz: "elizabeth", beth: "elizabeth", jen: "jennifer", jenny: "jennifer",
  becky: "rebecca", jess: "jessica", sue: "susan", pat: "patrick", rick: "richard", rich: "richard", dick: "richard", ed: "edward", eddie: "edward",
  tim: "timothy", ron: "ronald", don: "donald", ken: "kenneth", larry: "lawrence", jake: "jacob", zach: "zachary", nate: "nathan", vic: "victor",
};

/** "Mike Smith" and "Michael Smith" share a key; middle names are ignored. */
export function nameKey(full: string): string {
  const parts = full.toLowerCase().replace(/[^a-z\s'-]/g, "").split(/\s+/).filter(Boolean);
  if (parts.length < 2) return "";
  const first = NICK[parts[0]!] ?? parts[0];
  return `${first} ${parts[parts.length - 1]}`;
}

const digits = (p: string | null) => { const d = (p ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };

/** IDs of applicants (different people records) sharing phone, email or (nick)name. Same candidate across jobs is not a duplicate. */
export function duplicateIds(apps: { id: string; email: string; phone: string | null; full_name: string; candidate_id?: string | null }[]): Set<string> {
  const groups = new Map<string, typeof apps>();
  for (const a of apps) {
    for (const k of [a.email?.trim().toLowerCase() && `e:${a.email.trim().toLowerCase()}`, digits(a.phone) && `p:${digits(a.phone)}`, nameKey(a.full_name) && `n:${nameKey(a.full_name)}`]) {
      if (!k) continue;
      const list = groups.get(k) ?? []; list.push(a); groups.set(k, list);
    }
  }
  const out = new Set<string>();
  for (const list of groups.values()) {
    const people = new Set(list.map((a) => a.candidate_id ?? a.id));
    if (people.size > 1) list.forEach((a) => out.add(a.id));
  }
  return out;
}

export type SeenState = { baseline: string; seen: Record<string, string> };

/** Unseen = moved into its stage after this user started tracking and not yet opened since. */
export function isUnseen(a: { id: string; status_changed_at: string | null }, s: SeenState | null): boolean {
  if (!s || !a.status_changed_at) return false;
  return Date.parse(a.status_changed_at) > Date.parse(s.baseline) && s.seen[a.id] !== a.status_changed_at;
}
