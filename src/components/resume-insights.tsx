import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { FileText, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readApplicantResumeNow } from "@/lib/assistant.functions";
import { resumeTags, savedResume } from "@/lib/resume-profile";

/** Resume box on an applicant: open the file, and what the AI read from it (summary + tags). */
export function ResumeInsights({ app, onOpen, onRefresh }: {
  app: { id: string; resume_path: string | null; profile: unknown };
  onOpen: () => void;
  onRefresh: () => void;
}) {
  const read = useServerFn(readApplicantResumeNow);
  const [busy, setBusy] = useState(false);
  const saved = savedResume(app.profile);
  const tags = resumeTags(app.profile);

  async function readNow() {
    setBusy(true);
    try {
      const out = await read({ data: { applicationId: app.id } });
      if (out.outcome === "read") toast.success("Resume read.");
      else if (out.outcome === "unreadable" || out.outcome === "not_uploaded" || out.outcome === "failed") toast.error(out.message ?? "That resume couldn't be read.");
      onRefresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't read the resume.");
      onRefresh();
    }
    setBusy(false);
  }

  const chips = [tags.role, tags.seniority, saved?.years_experience != null ? `${saved.years_experience} yrs` : null,
    tags.education && tags.education !== "None listed" ? tags.education : null].filter(Boolean) as string[];

  return (
    <div className="rounded-xl border bg-background p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Resume</div>
          {!app.resume_path && <div className="mt-0.5 text-muted-foreground">No resume uploaded</div>}
          {app.resume_path && !saved && <div className="mt-0.5 text-muted-foreground">{busy ? "Reading…" : "Not read yet"}</div>}
          {saved?.status === "unreadable" && <div className="mt-0.5 text-muted-foreground">Couldn't be read. {saved.reason}</div>}
          {saved?.status === "failed" && <div className="mt-0.5 whitespace-nowrap text-muted-foreground">{busy ? "Reading…" : "Couldn't read —"}</div>}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {app.resume_path && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={readNow} title={saved ? "Have the AI read the resume again" : "Have the AI read the resume"}>
              {saved ? <RefreshCw className={busy ? "animate-spin" : ""} /> : <Sparkles />}{saved ? "Read again" : "Read"}
            </Button>
          )}
          {app.resume_path && <Button size="sm" variant="outline" onClick={onOpen}><FileText />Open</Button>}
        </div>
      </div>
      {saved?.status === "read" && (
        <div className="mt-2 space-y-2">
          {saved.summary && <p>{saved.summary}</p>}
          {chips.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {chips.map((c) => <span key={c} className="rounded-full bg-sapphire/10 px-2 py-0.5 text-xs font-medium text-sapphire">{c}</span>)}
            </div>
          )}
          {tags.skills.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {tags.skills.map((s) => <span key={s} className="rounded-full bg-secondary px-2 py-0.5 text-xs">{s}</span>)}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Read by AI{saved.language && saved.language.toLowerCase() !== "english" ? ` from ${saved.language}` : ""}. Check the resume before deciding.
          </p>
        </div>
      )}
    </div>
  );
}
