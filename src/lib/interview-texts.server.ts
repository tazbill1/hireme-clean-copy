import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { textFor, type Automations } from "@/lib/automations";
import { queueText, deliverDue } from "@/lib/messaging/outbox.server";
export async function confirmInterviewTexts(db: SupabaseClient<Database>, input: {
  applicationId: string; name: string; store: string; when: string; address: string | null;
  job: string; moved: boolean; auto: Automations;
}) {
  const candidate = textFor(input.auto, "booked", { first: input.name.split(" ")[0] ?? "", store: input.store, when: input.when, address: input.address });
  const manager = textFor(input.auto, "bookedManager", { name: input.name, when: input.when, job: input.job,
    change: input.moved ? "moved their interview to" : "booked an interview for" });
  const rows = await Promise.all([
    ...(candidate ? [queueText(db, { applicationId: input.applicationId, party: "candidate", purpose: "candidate_interview_booked", body: candidate })] : []),
    ...(manager ? [queueText(db, { applicationId: input.applicationId, party: "manager", purpose: "manager_interview_booked", body: manager })] : []),
  ]);
  const ids = rows.filter(r => r.status === "queued").map(r => r.id);
  if (ids.length) await deliverDue(db, { ids });
}