import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { reassignAlert, reassignEvent, reassignText } from "@/lib/reassign";

type Ctx = { supabase: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>; userId: string };

/**
 * Move an applicant to another open job (and so to that job's hiring manager), then tell the
 * new manager in hireme, by email and by text. The move itself runs as the signed-in person,
 * so store access rules decide who can hand off to whom, exactly like the old transfer.
 */
export const reassignApplicant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { applicationId: string; jobId: string }) =>
    z.object({ applicationId: z.string().uuid(), jobId: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const sb = ctx.supabase;
    const [{ data: app }, { data: job }] = await Promise.all([
      sb.from("applications").select("id, org_id, job_id, dealership_id, full_name").eq("id", data.applicationId).maybeSingle(),
      sb.from("jobs").select("id, org_id, title, dealership_id, status, hiring_manager, hiring_manager_user_id").eq("id", data.jobId).maybeSingle(),
    ]);
    if (!app) throw new Error("You don't have access to this applicant.");
    if (!job || job.org_id !== app.org_id) throw new Error("You can't move applicants to that job.");
    if (job.status !== "open") throw new Error("That job isn't open.");
    if (job.id === app.job_id) throw new Error("They're already on that job.");

    const [{ data: oldJob }, { data: stores }] = await Promise.all([
      sb.from("jobs").select("title").eq("id", app.job_id).maybeSingle(),
      sb.from("dealerships").select("id, name").in("id", [app.dealership_id, job.dealership_id]),
    ]);
    const storeName = (id: string) => stores?.find((s) => s.id === id)?.name ?? "";
    const toStore = storeName(job.dealership_id);
    const manager = (job.hiring_manager_user_id && job.hiring_manager?.trim()) || null;

    const { data: moved, error } = await sb.from("applications")
      .update({ job_id: job.id, dealership_id: job.dealership_id }).eq("id", app.id).select("id").maybeSingle();
    if (error || !moved) throw new Error("You can't move this applicant to that store.");
    await sb.from("application_events").insert({
      org_id: app.org_id, application_id: app.id, kind: "transfer", actor_id: ctx.userId,
      message: reassignEvent({ job: oldJob?.title ?? "", store: storeName(app.dealership_id) }, { job: job.title, store: toStore, manager }),
    });

    const notified = { inApp: false, email: false, text: false };
    const to = job.hiring_manager_user_id;
    if (!to || to === ctx.userId) return { manager, notified };
    try {
      const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
      const { appBaseUrl } = await import("@/lib/email/provider.server");
      const link = `${appBaseUrl()}/applicants?applicant=${app.id}`;
      const message = reassignAlert(app.full_name, job.title, toStore);
      const { data: member } = await admin.from("org_members").select("email, phone").eq("org_id", app.org_id).eq("user_id", to).maybeSingle();
      const { error: alertError } = await admin.from("notifications").insert({
        org_id: app.org_id, store_id: job.dealership_id, recipient_id: to, application_id: app.id, type: "reassigned", message,
      });
      notified.inApp = !alertError;
      const stamp = Date.now();
      if (member?.email) {
        const [{ loadEmailSettings }, { sendStaffEmail }, { data: org }] = await Promise.all([
          import("@/lib/email/outbox.server"), import("@/lib/weekly-summary.server"),
          admin.from("organizations").select("name").eq("id", app.org_id).maybeSingle(),
        ]);
        const out = await sendStaffEmail(admin, await loadEmailSettings(admin, app.org_id), {
          orgId: app.org_id, to: member.email, subject: message, footerName: org?.name ?? toStore, appUrl: appBaseUrl(),
          body: `${message}\n\nOpen the applicant: ${link}`, key: `reassign-${app.id}-${to}-${stamp}`,
        });
        notified.email = out.status === "sent" || out.status === "simulated";
      }
      const { toE164 } = await import("@/lib/messaging/core");
      const phone = toE164(member?.phone);
      if (phone) {
        const { queueText, deliverDue } = await import("@/lib/messaging/outbox.server");
        const row = await queueText(admin, { applicationId: app.id, party: "manager", purpose: "manager_reassigned", to: phone, body: reassignText(job.title, toStore, link) });
        if (row.status === "queued" && row.scheduled_for && Date.parse(row.scheduled_for) <= Date.now()) await deliverDue(admin, { ids: [row.id] });
        notified.text = row.status !== "blocked" && row.status !== "failed";
      }
    } catch (e) {
      console.error("Reassign alert failed", e instanceof Error ? e.message : "Unknown error");
    }
    return { manager, notified };
  });
