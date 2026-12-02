import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type Ctx = { supabase: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>; userId: string };

/** Conversations page: HR / recruiters (can_post_jobs) and platform admins only. */
async function requireHr(ctx: Ctx, orgId: string) {
  const [post, admin] = await Promise.all([
    ctx.supabase.rpc("can_post_jobs", { _org: orgId, _uid: ctx.userId }),
    ctx.supabase.rpc("is_platform_admin", { _uid: ctx.userId }),
  ]);
  if (!post.data && !admin.data) throw new Error("Only HR, recruiters and admins can use Conversations.");
}

const org = z.object({ orgId: z.string().uuid() });

export const listConversations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string }) => org.parse(d))
  .handler(async ({ data, context }) => {
    await requireHr(context as Ctx, data.orgId);
    const { data: rows, error } = await context.supabase.rpc("penny_conversations", { _org: data.orgId });
    if (error) throw new Error("Couldn't load conversations.");
    return (rows ?? []).map((r) => ({ ...r, open_flags: r.open_flags ?? [] }));
  });

export const openFlags = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; applicationId: string }) => org.extend({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireHr(context as Ctx, data.orgId);
    const { data: rows, error } = await context.supabase.from("conversation_flags").select("id,reason,message_id,created_at")
      .eq("org_id", data.orgId).eq("application_id", data.applicationId).is("resolved_at", null).order("created_at");
    if (error) throw new Error("Couldn't load flags.");
    return rows ?? [];
  });

/** Mark OK: resolves every open flag on this conversation as the signed-in user (RLS decides). */
export const resolveFlags = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; applicationId: string }) => org.extend({ applicationId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireHr(context as Ctx, data.orgId);
    const { data: rows, error } = await context.supabase.from("conversation_flags")
      .update({ resolved_at: new Date().toISOString(), resolved_by: context.userId })
      .eq("org_id", data.orgId).eq("application_id", data.applicationId).is("resolved_at", null).select("id");
    if (error) throw new Error("Couldn't mark this conversation OK.");
    return { resolved: rows?.length ?? 0 };
  });

/** Report a bad answer: a timeline note only; nothing is texted. */
export const reportBadAnswer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; applicationId: string; note: string }) => org.extend({ applicationId: z.string().uuid(), note: z.string().trim().min(1).max(1000) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireHr(context as Ctx, data.orgId);
    const { data: ok } = await context.supabase.rpc("can_access_application", { _app: data.applicationId, _uid: context.userId });
    if (!ok) throw new Error("You don't have access to this applicant.");
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { error } = await db.from("application_events").insert({ org_id: data.orgId, application_id: data.applicationId, kind: "assistant", message: `Bad answer reported: ${data.note}`, actor_id: context.userId });
    if (error) throw new Error("Couldn't save the report.");
    return { ok: true };
  });

/** Adds one confirmed line to "Anything else it should know". Only called after the person confirms. */
export const addAssistantKnowledge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; line: string }) => org.extend({ line: z.string().trim().min(1).max(300) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireHr(context as Ctx, data.orgId);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { appendKnowledge } = await import("@/lib/conversation-flags");
    const { data: row } = await db.from("messaging_settings").select("automations").eq("org_id", data.orgId).maybeSingle();
    const automations = (row?.automations ?? {}) as Record<string, any>;
    const assistant = (automations["assistant"] ?? {}) as Record<string, any>;
    const instructions = appendKnowledge(String(assistant["instructions"] ?? ""), data.line);
    if (instructions.length > 1500) throw new Error("\"Anything else it should know\" is full (1,500 characters). Edit it in Automatic texts first.");
    const { error } = await db.from("messaging_settings").upsert({ org_id: data.orgId, automations: { ...automations, assistant: { ...assistant, instructions } } as never, updated_at: new Date().toISOString() }, { onConflict: "org_id" });
    if (error) throw new Error("Couldn't save the line.");
    return { ok: true };
  });

/** Try Penny: the store's current assistant settings, nothing texted or saved. */
export const tryPenny = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { orgId: string; storeId: string; messages: { role: "user" | "assistant"; content: string }[] }) =>
    org.extend({ storeId: z.string().uuid(), messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(600) })).min(1).max(30) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireHr(context as Ctx, data.orgId);
    const { data: store } = await context.supabase.from("dealerships").select("name,assistant_name").eq("org_id", data.orgId).eq("id", data.storeId).maybeSingle();
    if (!store) throw new Error("Pick a store you can see.");
    const m = await import("@/lib/assistant.server");
    const { loadSettings } = await import("@/lib/messaging/outbox.server");
    const { parseAutomations, assistantRules } = await import("@/lib/automations");
    const { CANDIDATE_STYLE } = await import("@/lib/assistant-style");
    const settings = await loadSettings(context.supabase as never, data.orgId);
    const system = `You are ${store.assistant_name ?? "Penny"}, the AI HR assistant for ${store.name}. You text by SMS, so keep replies under 320 characters.
${assistantRules(parseAutomations(settings.automations), "candidate")}

${CANDIDATE_STYLE}
This is a practice conversation with a pretend applicant. Reply with only your next text message.`;
    try {
      const { generateText } = await import("ai");
      const p = await m.lovableProvider();
      const r = await generateText({ model: p.responses(m.LOVABLE_MODEL) as any, system, messages: data.messages, providerOptions: m.LOVABLE_OPTS });
      return { reply: r.text.trim() };
    } catch (e) { throw new Error(m.friendlyAiError(e)); }
  });
