/** Matching key for a typed employee name: case, spacing and punctuation ignored. Pure. */
export function referrerKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim();
}
