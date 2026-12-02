import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const loadReplyInbox = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string }) => z.object({ orgId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.rpc("reply_inbox", { _org: data.orgId });
    if (error) throw new Error("Couldn't load your inbox.");
    return (rows ?? []).sort((a, b) => Date.parse(b.latest_at) - Date.parse(a.latest_at));
  });

export const readApplicantReplies = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { orgId: string; appId: string; ids: string[] }) => z.object({ orgId: z.string().uuid(), appId: z.string().uuid(), ids: z.array(z.string().uuid()).max(1000) }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: count, error } = await context.supabase.rpc("read_applicant_replies", { _org: data.orgId, _app: data.appId, _ids: data.ids });
    if (error) throw new Error("Couldn't mark replies read.");
    return count ?? 0;
  });