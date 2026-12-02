import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { routingSchema } from "@/lib/routing";
import { approvalsSchema } from "@/lib/approvals";
import { stagesSchema } from "@/lib/stages";

type Ctx = { supabase: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>; userId: string };

/** Recruiting/HR (the people who can post jobs) own applicant routing, like status rules. */
async function access(ctx: Ctx, orgId: string) {
  const [m, p, post] = await Promise.all([
    ctx.supabase.rpc("is_org_member", { _org: orgId, _uid: ctx.userId }),
    ctx.supabase.rpc("is_platform_admin", { _uid: ctx.userId }),
    ctx.supabase.rpc("can_post_jobs", { _org: orgId, _uid: ctx.userId }),
  ]);
  return { member: !!m.data || !!p.data, canEdit: !!post.data || !!p.data };
}

async function storedAutomations(orgId: string) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data } = await db.from("messaging_settings").select("automations").eq("org_id", orgId).maybeSingle();
  return { db, automations: (data?.automations ?? {}) as Record<string, unknown> };
}

/** The group's routing settings, plus the stores and open jobs the person can see (for overrides). */
export const getRouting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string }) => z.object({ orgId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const a = await access(ctx, data.orgId);
    if (!a.member) throw new Error("Not a member of this group.");
    const { routingFrom } = await import("@/lib/routing");
    const { automations } = await storedAutomations(data.orgId);
    const [{ data: stores }, { data: jobs }] = await Promise.all([
      ctx.supabase.from("dealerships").select("id, name").eq("org_id", data.orgId).order("name"),
      ctx.supabase.from("jobs").select("id, title, dealership_id, hiring_manager").eq("org_id", data.orgId).eq("status", "open").order("title"),
    ]);
    const { approvalsFrom } = await import("@/lib/approvals");
    const { stagesFrom } = await import("@/lib/stages");
    return { canEdit: a.canEdit, routing: routingFrom(automations), approvals: approvalsFrom(automations), stages: stagesFrom(automations), stores: stores ?? [], jobs: jobs ?? [] };
  });

/** Recruiting/HR: save routing. Turning recruiter-first on starts its clock now (only later applicants are held). */
export const saveRouting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; routing: unknown; approvals?: unknown; stages?: unknown }) =>
    z.object({ orgId: z.string().uuid(), routing: routingSchema, approvals: approvalsSchema.optional(), stages: stagesSchema.optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const a = await access(context as Ctx, data.orgId);
    if (!a.canEdit) throw new Error("Only Recruiting/HR and group admins can change applicant routing.");
    const { routingFrom, stampRouting } = await import("@/lib/routing");
    const { db, automations } = await storedAutomations(data.orgId);
    const routing = stampRouting(data.routing, routingFrom(automations), new Date().toISOString());
    const { cleanStages, stagesProblem } = await import("@/lib/stages");
    const stages = data.stages ? cleanStages(data.stages) : undefined;
    const problem = stages ? stagesProblem(stages) : null;
    if (problem) throw new Error(problem);
    const { error } = await db.from("messaging_settings").upsert(
      {
        org_id: data.orgId,
        automations: { ...automations, routing, ...(data.approvals ? { approvals: data.approvals } : {}), ...(stages ? { stages } : {}) } as never,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "org_id" },
    );
    if (error) throw new Error(error.message);
    return { routing, approvals: data.approvals, stages };
  });

/** Recruiting/HR: send an applicant who's with the recruiter on to their hiring manager. */
export const sendToHiringManager = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    // Read as the signed-in person: store access rules decide whether they can see this applicant.
    const { data: app } = await ctx.supabase.from("applications").select("id, org_id").eq("id", data.applicationId).maybeSingle();
    if (!app) throw new Error("You don't have access to this applicant.");
    const a = await access(ctx, app.org_id);
    if (!a.canEdit) throw new Error("Only Recruiting/HR can send applicants to the hiring manager.");
    const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
    const { handoffToManager } = await import("@/lib/routing.server");
    return handoffToManager(admin, app.id, { actorId: ctx.userId });
  });
