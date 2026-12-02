/** Per-person "already viewed" memory for dashboard to-do tasks (pure, tested). */
export type TodoSeen = { keys: string[] } | null;

/** First visit: everything currently listed counts as seen. Later: keep seen keys. */
export function baselineSeen(current: string[], stored: TodoSeen): string[] {
  return stored ? stored.keys : [...current];
}

export function unseenKeys(current: string[], seen: string[]): Set<string> {
  const s = new Set(seen);
  return new Set(current.filter((k) => !s.has(k)));
}

/** Mark one task viewed; drop keys for tasks that no longer exist so storage stays small. */
export function markSeen(seen: string[], key: string, current: string[]): string[] {
  const live = new Set(current);
  return [...new Set([...seen.filter((k) => live.has(k)), key])];
}
