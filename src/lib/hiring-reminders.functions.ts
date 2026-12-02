import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { reminderPreference } from "@/lib/hiring-reminders";

export const myHiringReminders = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string }) => z.object({ orgId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: member } = await context.supabase.from("org_members").select("email,phone,role").eq("org_id", data.orgId).eq("user_id", context.userId).maybeSingle();
    if (!member) throw new Error("You're not a member of this group.");
    const { data: pref, error } = await context.supabase.from("hiring_reminder_preferences").select("enabled").eq("org_id", data.orgId).eq("user_id", context.userId).maybeSingle();
    if (error) throw new Error("Couldn't load your reminder setting.");
    return { ...member, enabled: reminderPreference(pref?.enabled, member.role) };
  });

export const setMyHiringReminders = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string; enabled: boolean }) => z.object({ orgId: z.string().uuid(), enabled: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: saved, error } = await context.supabase.from("hiring_reminder_preferences").upsert({ org_id: data.orgId, user_id: context.userId, enabled: data.enabled, updated_at: new Date().toISOString() }).select("enabled").single();
    if (error || !saved) throw new Error("Couldn't save your reminder setting.");
    return saved;
  });

export const applicantHiringReminders = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string; appId: string }) => z.object({ orgId: z.string().uuid(), appId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: items, error } = await context.supabase.rpc("applicant_hiring_reminder_history", { _org: data.orgId, _app: data.appId });
    if (error) throw new Error("Couldn't load hiring reminders.");
    // Read only the rows loaded in this conversation, for this viewer only.
    if (items?.length) {
      const { error: readError } = await context.supabase.rpc("read_hiring_reminders", { _org: data.orgId, _app: data.appId, _ids: items.map(i => i.id) });
      if (readError) throw new Error("Couldn't mark hiring reminders read.");
    }
    return items ?? [];
  });