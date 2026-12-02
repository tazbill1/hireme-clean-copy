/** Lead-source results: leads, hires, closing % and cost per hire. Pure, tested. */
import { SOURCE_CHANNELS } from "@/lib/sources";

export const REFERRAL_CHANNEL = "Employee referral";

export type MetricApp = { id: string; source_channel: string | null; status: string; hired_at: string | null; dealership_id: string };
export type MetricBonus = { applicant_id: string; amount: number | null; status: string };
export type MetricSpend = { source: string; amount: number };

export const isHired = (a: Pick<MetricApp, "status" | "hired_at">) => a.status === "hired" || !!a.hired_at;

/** Whole-number closing % (hires / leads); 0 when there are no leads. */
export function closingPct(leads: number, hires: number): number {
  return leads > 0 ? Math.round((hires / leads) * 100) : 0;
}

/** Cost per hire rounded to dollars; null when cost is unknown or there are no hires. */
export function costPerHire(cost: number | null, hires: number): number | null {
  if (cost == null || hires <= 0) return null;
  return Math.round(cost / hires);
}

export type SourceRow = { source: string; leads: number; hires: number; closing: number; cost: number | null; costPerHire: number | null };

/**
 * One row per source. Referral cost = bonuses owed or paid (void / not eligible excluded).
 * Other sources use entered spend; with no spend entered their cost is unknown (null).
 */
export function sourceMetrics(apps: MetricApp[], bonuses: MetricBonus[], spend: MetricSpend[] | null): SourceRow[] {
  const by = new Map<string, { leads: number; hires: number }>();
  for (const a of apps) {
    const s = a.source_channel || "Other";
    const x = by.get(s) ?? { leads: 0, hires: 0 };
    x.leads++; if (isHired(a)) x.hires++;
    by.set(s, x);
  }
  const ids = new Set(apps.map((a) => a.id));
  const referralCost = bonuses.filter((b) => ids.has(b.applicant_id) && (b.status === "pending" || b.status === "paid"))
    .reduce((t, b) => t + Number(b.amount ?? 0), 0);
  const spendBy = new Map<string, number>();
  for (const s of spend ?? []) spendBy.set(s.source, (spendBy.get(s.source) ?? 0) + Number(s.amount));
  const order = [...SOURCE_CHANNELS, ...[...by.keys()].filter((k) => !(SOURCE_CHANNELS as readonly string[]).includes(k))];
  return order.filter((s) => by.has(s)).map((s) => {
    const x = by.get(s)!;
    const cost = s === REFERRAL_CHANNEL ? referralCost : spend && spendBy.has(s) ? spendBy.get(s)! : null;
    return { source: s, ...x, closing: closingPct(x.leads, x.hires), cost, costPerHire: costPerHire(cost, x.hires) };
  });
}

export type StoreRow = { storeId: string; name: string; referrals: number; hires: number; closing: number };

/** Referral leaderboard per store: most hires first, then most referrals, then name. */
export function storeLeaderboard(apps: MetricApp[], stores: { id: string; name: string }[]): StoreRow[] {
  return stores.map((s) => {
    const mine = apps.filter((a) => a.dealership_id === s.id && a.source_channel === REFERRAL_CHANNEL);
    const hires = mine.filter(isHired).length;
    return { storeId: s.id, name: s.name, referrals: mine.length, hires, closing: closingPct(mine.length, hires) };
  }).sort((a, b) => b.hires - a.hires || b.referrals - a.referrals || a.name.localeCompare(b.name));
}

/** "2026-11" style month key -> first day of month (date column value). */
export function monthStart(month: string): string | null {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? `${month}-01` : null;
}
