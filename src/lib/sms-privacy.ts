/** Shared fail-closed SMS boundary. Links are restricted to the app, never user supplied. */
export const SMS_APP = "https://workwithwerk.com";
export function smsApplicantName(name: string) {
  const words = name.trim().split(/\s+/);
  return words.length > 1 ? `${words[0]} ${words.at(-1)?.[0] ?? ""}.` : words[0] ?? "Applicant";
}
export function smsLink(id?: string | null) { return id && /^[0-9a-f-]{36}$/i.test(id) ? `${SMS_APP}/applicants?applicant=${id}` : `${SMS_APP}/ask`; }
export function smsPrivacy(body: string, link = smsLink(), names: string[] = []) {
  let text = body;
  for (const name of names.filter(n => typeof n === "string" && n.trim().includes(" ")).sort((a,b) => b.length-a.length)) text = text.split(name).join(smsApplicantName(name));
  const inspected = text.replace(/https:\/\/workwithwerk\.com\/(?:applicants\?applicant=[0-9a-f-]{36}(?:&tab=messages)?|ask\b|book\/[A-Za-z0-9_.~-]+|api\/public\/(?:offer|docs)\/[A-Za-z0-9_.~-]+)(?=$|[\s).])/gi, "");
  const unsafe = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(inspected)
    || /\b\d{3}[- ]\d{2}[- ]\d{4}\b/.test(inspected)
    || /(?:\+?\d[\s().-]*){10,15}/.test(inspected)
    || /\b(?:SSN|social security|date of birth|DOB|driver'?s? licen[cs]e|salary expectations?|pay history|resume contents?|home address)\b/i.test(inspected)
    || /\b\d+\s+[A-Za-z][A-Za-z .]+\s(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|court|ct)\b/i.test(inspected)
    || /https?:\/\//i.test(inspected)
    || /\b(?:earned|previous(?:ly)? paid|expects? to (?:earn|make)|salary expectation)\b/i.test(inspected);
  return unsafe ? `I can't share that by text, here's the link: ${link}` : text;
}
export function staffSmsPriority(body: string) { return /^(?:[12]|\d+[HMPIR]|STOP\s+REMINDERS|[IR])$/i.test(body.trim()); }
export function pendingSmsValid(expiresAt: string, now = Date.now()) { return Date.parse(expiresAt) > now; }
