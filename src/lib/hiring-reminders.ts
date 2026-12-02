export function reminderPreference(enabled: boolean | undefined, role: string) {
  return enabled ?? role === "hiring_manager";
}

export function reminderReply(body: string) {
  const value = body.trim().toUpperCase();
  if (value === "STOP REMINDERS") return { stop: true as const };
  const match = /^([1-9]|1[0-9]|2[0-5])([HMPIR])$/.exec(value);
  return match ? { position: Number(match[1]), code: match[2] } : null;
}