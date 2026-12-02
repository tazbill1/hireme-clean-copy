import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type Ctx = { supabase: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>; userId: string };
const input = (d: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(d);

/** Reads the applicant as the signed-in person (store/department access decides), plus their HR rights. */
async function load(ctx: Ctx, applicationId: string) {
  const { data: app } = await ctx.supabase.from("applications")
    .select("id, org_id, job_id, dealership_id, full_name, status").eq("id", applicationId).maybeSingle();
  if (!app) throw new Error("You don't have access to this applicant.");
  const [hr, platform, settings, events] = await Promise.all([
    ctx.supabase.rpc("can_post_jobs", { _org: app.org_id, _uid: ctx.userId }),
    ctx.supabase.rpc("is_platform_admin", { _uid: ctx.userId }),
    ctx.supabase.from("messaging_settings").select("automations").eq("org_id", app.org_id).maybeSingle(),
    ctx.supabase.from("application_events").select("kind, actor_id, created_at").eq("org_id", app.org_id).eq("application_id", app.id)
      .in("kind", ["offer_approval_requested", "offer_approved"]).order("created_at"),
  ]);
  const { approvalsFrom, approvalState, offersNeedApproval } = await import("@/lib/approvals");
  const required = offersNeedApproval(approvalsFrom(settings.data?.automations));
  const list = events.data ?? [];
  return { app, isHr: !!hr.data || !!platform.data, required, state: approvalState(required, list), events: list };
}

async function names(admin: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>, app: { job_id: string; dealership_id: string }) {
  const [{ data: job }, { data: store }] = await Promise.all([
    admin.from("jobs").select("title, hiring_manager_user_id").eq("id", app.job_id).maybeSingle(),
    admin.from("dealerships").select("name").eq("id", app.dealership_id).maybeSingle(),
  ]);
  return { job: job?.title ?? "", manager: job?.hiring_manager_user_id ?? null, store: store?.name ?? "" };
}

/** Where an applicant stands on HR approval, and what this person can do about it. */
export const getApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(input)
  .handler(async ({ data, context }) => {
    const r = await load(context as Ctx, data.applicationId);
    return { required: r.required, state: r.state, isHr: r.isHr };
  });

/** Manager: ask HR to approve an offer. Adds a timeline line and alerts HR in hireme. */
export const requestApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(input)
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const r = await load(ctx, data.applicationId);
    if (!r.required) throw new Error("Your group doesn't need HR approval for offers.");
    if (r.state === "approved") return { state: r.state, notified: 0 };
    const { approvalRequestAlert, approvalRequestEvent } = await import("@/lib/approvals");
    const { error } = await ctx.supabase.from("application_events").insert({
      org_id: r.app.org_id, application_id: r.app.id, kind: "offer_approval_requested", actor_id: ctx.userId,
      message: approvalRequestEvent(),
    });
    if (error) throw new Error("Couldn't send the request. Please try again.");
    const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
    const n = await names(admin, r.app);
    const { data: owner } = await admin.from("applications").select("assigned_recruiter").eq("id", r.app.id).maybeSingle();
    let to = owner?.assigned_recruiter ? [owner.assigned_recruiter] : [];
    if (!to.length) {
      const { data: hr } = await admin.from("org_members").select("user_id").eq("org_id", r.app.org_id).in("role", ["recruiter", "group_admin"]);
      to = (hr ?? []).map((m) => m.user_id);
    }
    const allowed: string[] = [];
    for (const uid of to.filter((u) => u !== ctx.userId)) {
      const { data: ok } = await admin.rpc("can_access_application", { _app: r.app.id, _uid: uid });
      if (ok) allowed.push(uid);
    }
    if (allowed.length)
      await admin.from("notifications").insert(allowed.map((uid) => ({
        org_id: r.app.org_id, store_id: r.app.dealership_id, recipient_id: uid, application_id: r.app.id,
        type: "approval_requested", message: approvalRequestAlert(r.app.full_name, n.job, n.store),
      })));
    return { state: "requested" as const, notified: allowed.length };
  });

/** HR: approve an offer. Saved as the signed-in person, so the database checks they're HR. */
export const approveOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(input)
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const r = await load(ctx, data.applicationId);
    if (!r.isHr) throw new Error("Only HR can approve offers.");
    if (r.state === "approved") return { state: r.state };
    const { approvedAlert, approvedEvent } = await import("@/lib/approvals");
    const { error } = await ctx.supabase.from("application_events").insert({
      org_id: r.app.org_id, application_id: r.app.id, kind: "offer_approved", actor_id: ctx.userId, message: approvedEvent(),
    });
    if (error) throw new Error(error.message.includes("Only HR") ? "Only HR can approve offers." : "Couldn't save the approval. Please try again.");
    try {
      const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
      const n = await names(admin, r.app);
      const requesters = r.events.filter((e) => e.kind === "offer_approval_requested").map((e) => e.actor_id);
      const to = [...new Set([n.manager, ...requesters].filter((u): u is string => !!u && u !== ctx.userId))];
      const allowed: string[] = [];
      for (const uid of to) {
        const { data: ok } = await admin.rpc("can_access_application", { _app: r.app.id, _uid: uid });
        if (ok) allowed.push(uid);
      }
      if (allowed.length)
        await admin.from("notifications").insert(allowed.map((uid) => ({
          org_id: r.app.org_id, store_id: r.app.dealership_id, recipient_id: uid, application_id: r.app.id,
          type: "offer_approved", message: approvedAlert(r.app.full_name, n.job),
        })));
    } catch (e) {
      console.error("approval alert failed", e instanceof Error ? e.message : "Unknown error");
    }
    return { state: "approved" as const };
  });
