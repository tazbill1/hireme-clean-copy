import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Scheduled job (every 5 min): texting workflows, status rules, recruiter hand-offs, the weekly HR summary, reading new resumes and AI fit checks. Checks the cron secret. */
export const Route = createFileRoute("/api/public/cron/workflows")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runWorkflows } = await import("@/lib/workflows/run.server");
        const { runWeeklySummaries } = await import("@/lib/weekly-summary.server");
        const { runStatusRules } = await import("@/lib/status-rules.server");
        const { appBaseUrl } = await import("@/lib/email/provider.server");
        const result = await runWorkflows(supabaseAdmin);
        const statusRules = await runStatusRules(supabaseAdmin);
        const { runAutoHandoffs } = await import("@/lib/routing.server");
        const handoffs = await runAutoHandoffs(supabaseAdmin);
        const weekly = await runWeeklySummaries(supabaseAdmin, { appUrl: appBaseUrl(request) });
        const { notifyDueReferralBonuses } = await import("@/lib/referrals.server");
        const referrals = await notifyDueReferralBonuses(supabaseAdmin);
        const { runHiringReminders } = await import("@/lib/hiring-reminders.server");
        const hiring = await runHiringReminders(supabaseAdmin);
        // Last, so a slow AI read never holds up texts and reminders.
        const { readPendingResumes } = await import("@/lib/resume-read.server");
        const resumes = await readPendingResumes(supabaseAdmin).catch(() => ({ resumesRead: 0, resumesSkipped: 0 }));
        const { checkPendingFits } = await import("@/lib/ai-fit.server");
        const fits = await checkPendingFits(supabaseAdmin).catch(() => ({ fitsChecked: 0 }));
        return Response.json({ ...result, statusRules, handoffs, weekly, ...referrals, ...hiring, ...resumes, ...fits, at: new Date().toISOString() });
      },
    },
  },
});
