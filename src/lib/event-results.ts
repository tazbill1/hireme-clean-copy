export function eventResults(apps: { status: string }[], visits: number | null) {
  const applicants = apps.length;
  return { applicants, hires: apps.filter((a) => a.status === "hired").length, conversion: visits && visits > 0 ? Math.round(applicants / visits * 100) : null };
}

export function eventAcceptsStore(storeIds: string[], storeId: string) {
  return storeIds.includes(storeId);
}