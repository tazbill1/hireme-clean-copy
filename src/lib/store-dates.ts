import { dayKey } from "@/lib/applicant-filters";

/** Store calendar dates never fall back to the viewer's clock. */
export function storeDay(moment: Date | string | number, timeZone?: string | null): string {
  let zone = timeZone || "America/Chicago";
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zone });
  } catch {
    zone = "America/Chicago";
  }
  return dayKey(moment, zone);
}

/** Includes earlier today, matching the existing Reschedule rule. */
export function isStoreUpcoming(startsAt: string, timeZone?: string | null, now = Date.now()) {
  return storeDay(startsAt, timeZone) >= storeDay(now, timeZone);
}

export function isNewToday(
  app: { created_at: string; archived_at?: string | null },
  timeZone?: string | null,
  now = Date.now(),
) {
  return !app.archived_at && storeDay(app.created_at, timeZone) === storeDay(now, timeZone);
}

/** Calendar-only strings are already store dates; do not shift saved due dates. */
export function storeDate(moment: string, timeZone?: string | null) {
  return /^\d{4}-\d{2}-\d{2}$/.test(moment) ? moment : storeDay(moment, timeZone);
}

/** Ask tools use an inclusive start and exclusive end; datetime bounds stay instants. */
export function inStoreDateRange(moment: string, from?: string | null, to?: string | null, timeZone?: string | null) {
  const after = !from || (/^\d{4}-\d{2}-\d{2}$/.test(from) ? storeDay(moment, timeZone) >= from : Date.parse(moment) >= Date.parse(from));
  const before = !to || (/^\d{4}-\d{2}-\d{2}$/.test(to) ? storeDay(moment, timeZone) < to : Date.parse(moment) < Date.parse(to));
  return after && before;
}

/** Broad database bounds include every store; exact calendar filtering follows reads. */
export function storeDateQueryBound(date: string, end = false) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(Date.parse(date) + (end ? 36 : -36) * 3600e3).toISOString() : date;
}