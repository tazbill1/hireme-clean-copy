/** Friendly openers for Penny's unprompted staff/manager texts (never on replies). Pure: wording only, never codes, links or timing. */
export const FRIENDLY_OPENERS = ["Hope your day's going well.", "Quick one for you.", "Hope things are good at the store.", "Got a sec?"] as const;
export const FRIENDLY_PURPOSES = new Set(["hiring_reminder", "manager_summary", "interview_reminder_manager"]);
const BRAND = "hireme by WerkandMe:";

export function greetingFor(now: number, timeZone: string) {
  let hour = 12;
  try { hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(now)) % 24; } catch { /* keep afternoon */ }
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export function firstName(name?: string | null) {
  const n = (name ?? "").trim();
  if (!n || n.includes("@") || /^(staff member|the hiring manager)$/i.test(n)) return null;
  return n.split(/\s+/)[0];
}

function pick(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FRIENDLY_OPENERS[h % FRIENDLY_OPENERS.length];
}

/** Adds "Good morning, Staff Member! Quick one for you." after the brand line and an easy next step when none exists. */
export function friendlyText(body: string, o: { name?: string | null | undefined; timeZone?: string | null | undefined; now: number; seed?: string | undefined }) {
  const first = firstName(o.name);
  const hello = `${greetingFor(o.now, o.timeZone || "America/Chicago")}${first ? `, ${first}` : ""}! ${pick(`${o.seed ?? ""}${body}${Math.floor(o.now / 864e5)}`)}`;
  const branded = body.startsWith(BRAND);
  let rest = (branded ? body.slice(BRAND.length) : body).trim();
  if (!/\breply\b/i.test(rest) && /https?:\/\//.test(rest)) rest = `${rest}\nTap the link when you get a sec.`;
  return branded ? `${BRAND} ${hello} ${rest}` : `${hello} ${rest}`;
}
