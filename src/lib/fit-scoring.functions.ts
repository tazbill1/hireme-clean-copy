import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { canToggleStoreScreening, fitScoringSchema } from "@/lib/ai-fit";

type Ctx = { supabase: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>; userId: string };

/** Same people who own routing and status rules: Recruiting/HR, group admins, platform admins. */
async function access(ctx: Ctx, orgId: string) {
  const [m, p, post] = await Promise.all([
    ctx.supabase.rpc("is_org_member", { _org: orgId, _uid: ctx.userId }),
    ctx.supabase.rpc("is_platform_admin", { _uid: ctx.userId }),
    ctx.supabase.rpc("can_post_jobs", { _org: orgId, _uid: ctx.userId }),
  ]);
  return { member: !!m.data || !!p.data, canEdit: !!post.data || !!p.data, platform: !!p.data };
}

export const getFitScoring = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string }) => z.object({ orgId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const a = await access(ctx, data.orgId);
    if (!a.member) throw new Error("Not a member of this group.");
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: row } = await db.from("messaging_settings").select("automations").eq("org_id", data.orgId).maybeSingle();
    const { fitScoringFrom, aiScreeningFrom, screeningSince } = await import("@/lib/ai-fit");
    const screening = aiScreeningFrom(row?.automations);
    // Stores this person can see (RLS), each with whether they may switch it.
    const { data: stores } = await ctx.supabase.from("dealerships").select("id, name").eq("org_id", data.orgId).order("name");
    const list = await Promise.all((stores ?? []).map(async (s) => {
      const reach = a.canEdit ? (a.platform || !!(await ctx.supabase.rpc("can_access_store", { _org: data.orgId, _store: s.id, _uid: ctx.userId })).data) : false;
      return { id: s.id, name: s.name, since: screeningSince(screening, s.id), canEdit: a.canEdit && reach };
    }));
    return { canEdit: a.canEdit, scoring: fitScoringFrom(row?.automations), stores: list };
  });

/** Saves automations.fitScoring label cutoffs (instant; no re-check). */
export const saveFitScoring = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; scoring: unknown }) => z.object({ orgId: z.string().uuid(), scoring: fitScoringSchema }).parse(d))
  .handler(async ({ data, context }) => {
    const a = await access(context as Ctx, data.orgId);
    if (!a.canEdit) throw new Error("Only Recruiting/HR and group admins can change fit labels.");
    const { fitScoringProblem } = await import("@/lib/ai-fit");
    const scoring = { strong: data.scoring.strong, worth: data.scoring.worth };
    const problem = fitScoringProblem(scoring);
    if (problem) throw new Error(problem);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: row } = await db.from("messaging_settings").select("automations").eq("org_id", data.orgId).maybeSingle();
    const automations = (row?.automations ?? {}) as Record<string, unknown>;
    const { error } = await db.from("messaging_settings").upsert(
      { org_id: data.orgId, automations: { ...automations, fitScoring: scoring } as never, updated_at: new Date().toISOString() },
      { onConflict: "org_id" },
    );
    if (error) throw new Error(error.message);
    return { scoring };
  });

/** Switches AI applicant screening for one store. ON stamps a new activation time; OFF removes it. */
export const saveStoreScreening = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; storeId: string; on: boolean }) => z.object({ orgId: z.string().uuid(), storeId: z.string().uuid(), on: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const a = await access(ctx, data.orgId);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const [{ data: store }, reach] = await Promise.all([
      db.from("dealerships").select("id").eq("org_id", data.orgId).eq("id", data.storeId).maybeSingle(),
      ctx.supabase.rpc("can_access_store", { _org: data.orgId, _store: data.storeId, _uid: ctx.userId }),
    ]);
    if (!canToggleStoreScreening({ canPostJobs: a.canEdit, platformAdmin: a.platform, storeInOrg: !!store, storeAccess: !!reach.data })) {
      throw new Error("Only Recruiting/HR with access to this store can change AI applicant screening.");
    }
    const dbWithScreeningRpc = db as import("@supabase/supabase-js").SupabaseClient;
    const { data: since, error } = await dbWithScreeningRpc.rpc("set_store_ai_screening", {
      _org: data.orgId,
      _store: data.storeId,
      _on: data.on,
    });
    if (error) throw new Error("Couldn't save the setting.");
    return { since: typeof since === "string" ? since : null };
  });
