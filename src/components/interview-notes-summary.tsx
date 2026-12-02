import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { summarizeInterviewNotes } from "@/lib/interview-notes.functions";

type Summary = Awaited<ReturnType<typeof summarizeInterviewNotes>>;

/** "Summarize interview notes": the key points from every interviewer's scorecard and feedback. */
export function InterviewNotesSummary({ appId }: { appId: string }) {
  const run = useServerFn(summarizeInterviewNotes);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Summary | null>(null);
  async function go() {
    setBusy(true);
    try { setOut(await run({ data: { applicationId: appId } })); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't summarize the notes."); }
    setBusy(false);
  }
  return (
    <div className="mt-3 border-t pt-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">Interview notes summary</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={go}><Sparkles />{busy ? "Summarizing…" : out ? "Summarize again" : "Summarize notes"}</Button>
      </div>
      {!out && <p className="mt-1 text-xs text-muted-foreground">Turns everyone's scorecards and quick feedback into a few key points.</p>}
      {out && (
        <div className="mt-2 space-y-2">
          <p>{out.summary}</p>
          {([["Strengths", out.strengths], ["Concerns", out.concerns], ["Still to check", out.open_questions]] as const).map(([t, list]) => list.length > 0 && (
            <div key={t}><div className="text-xs font-semibold">{t}</div><ul className="list-disc space-y-0.5 pl-5">{list.map((x) => <li key={x}>{x}</li>)}</ul></div>
          ))}
          {out.agreement && <p className="text-xs"><span className="font-semibold">Interviewers: </span>{out.agreement}</p>}
          <p className="text-xs text-muted-foreground">AI summary of {out.interviewers} {out.interviewers === 1 ? "interviewer's" : "interviewers'"} notes. Not saved; check the scorecards before deciding.</p>
        </div>
      )}
    </div>
  );
}
