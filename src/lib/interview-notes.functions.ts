import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

/** "Summarize interview notes" on an applicant. Runs as the signed-in user, so access rules
 * decide which notes it can read. Nothing is saved, texted or emailed. */
export const summarizeInterviewNotes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: { applicationId: string }) => z.object({ applicationId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const sb = context.supabase;
    const { data: app } = await sb.from("applications").select("id, job_id").eq("id", data.applicationId).maybeSingle();
    if (!app) throw new Error("Applicant not found.");
    const [{ data: cards }, { data: job }] = await Promise.all([
      sb.from("interview_scorecards").select("author_name, submitted_at, answers, notes, recommendation, feedback_rating, feedback_recommendation, feedback_notes, feedback_on_time, feedback_experience, feedback_culture, feedback_event_id")
        .eq("application_id", app.id).order("created_at"),
      sb.from("jobs").select("title, interview_kit_id").eq("id", app.job_id).maybeSingle(),
    ]);
    const { cardsWithNotes, notesForAi, NOTES_SYSTEM_PROMPT, notesSummarySchema, cleanNotesSummary } = await import("@/lib/interview-notes");
    const withNotes = cardsWithNotes(cards ?? []);
    if (!withNotes.length) throw new Error("No interview notes yet. They show up once an interviewer submits a scorecard or quick feedback.");
    const { parseKitQuestions } = await import("@/lib/interview-kits");
    const kit = job?.interview_kit_id
      ? (await sb.from("interview_kits").select("questions").eq("id", job.interview_kit_id).maybeSingle()).data
      : null;
    const notes = notesForAi(withNotes, parseKitQuestions(kit?.questions));
    const { streamText, Output } = await import("ai");
    const { lovableProvider, LOVABLE_MODEL, LOVABLE_OPTS, friendlyAiError } = await import("@/lib/assistant.server");
    try {
      const p = await lovableProvider();
      const result = streamText({
        model: p.responses(LOVABLE_MODEL) as any,
        system: NOTES_SYSTEM_PROMPT,
        messages: [{ role: "user", content: `Job: ${job?.title ?? "Dealership role"}\n\nInterview notes:\n${notes}` }],
        output: Output.object({ schema: notesSummarySchema }),
        providerOptions: LOVABLE_OPTS,
      });
      return { ...cleanNotesSummary(notesSummarySchema.parse(await result.output)), interviewers: withNotes.length };
    } catch (e) {
      throw new Error(friendlyAiError(e));
    }
  });
