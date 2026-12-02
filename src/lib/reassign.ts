/** "Reassign to" picker: who an applicant can be handed to, and the wording. Pure, tested. */

export type ReassignJob = {
  id: string;
  title: string;
  dealership_id: string;
  status: string;
  hiring_manager: string | null;
  hiring_manager_user_id: string | null;
};

export type ReassignOption = { id: string; label: string; managerName: string | null; sameRegion: boolean };

/**
 * An applicant's manager is their job's hiring manager, so reassigning means moving
 * them to another open job. Options are labeled by manager first, so people pick a person.
 */
export function reassignOptions(
  jobs: ReassignJob[],
  current: { job_id: string; dealership_id: string },
  storeName: (storeId: string) => string,
  regionOf: (storeId: string) => string | null,
): ReassignOption[] {
  const home = regionOf(current.dealership_id);
  return jobs
    .filter((j) => j.status === "open" && j.id !== current.job_id)
    .map((j) => {
      const managerName = (j.hiring_manager_user_id && j.hiring_manager?.trim()) || null;
      const where = `${j.title} at ${storeName(j.dealership_id) || "another store"}`;
      return {
        id: j.id,
        managerName,
        label: managerName ? `${managerName} · ${where}` : `No manager yet · ${where}`,
        sameRegion: regionOf(j.dealership_id) === home,
      };
    })
    .sort((a, b) =>
      Number(!a.managerName) - Number(!b.managerName) ||
      (a.managerName ?? "").localeCompare(b.managerName ?? "") ||
      a.label.localeCompare(b.label));
}

/** In-app alert and email subject for the new manager. */
export const reassignAlert = (applicant: string, jobTitle: string, store: string) =>
  `${applicant.trim() || "An applicant"} was reassigned to you for ${jobTitle.trim() || "an opening"} at ${store.trim() || "your store"}.`;

/** Text to the new manager: no applicant name or details, just a link (no personal info by text). */
export const reassignText = (jobTitle: string, store: string, link: string) =>
  `hireme by WerkandMe: An applicant for ${jobTitle.trim() || "an opening"} at ${store.trim() || "your store"} was reassigned to you. ${link}`;

/** The applicant's history line. */
export const reassignEvent = (from: { job: string; store: string }, to: { job: string; store: string; manager: string | null }) =>
  `Reassigned from ${from.job || "their job"} at ${from.store || "their store"} to ${to.manager ? `${to.manager} (${to.job} at ${to.store})` : `${to.job} at ${to.store}`}`;
