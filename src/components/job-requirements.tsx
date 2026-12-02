import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { levelOf, MAX_REQUIREMENTS, newRequirementId, type Requirement, type RequirementLevel } from "@/lib/ai-fit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const SUGGESTIONS = [
  "Valid driver's license",
  "ASE certification",
  "2+ years at a dealership",
  "Forklift certification",
  "CDK or Reynolds experience",
  "Automotive sales experience",
];

/**
 * Requirements on a job. Where AI screening is on, required items are classified Meets / Not met /
 * Unknown; optional items are evidence only. Nobody is rejected automatically.
 */
export function JobRequirements({ value, onChange }: { value: Requirement[]; onChange: (r: Requirement[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = (text: string) => {
    const t = text.replace(/\s+/g, " ").trim();
    if (t.length < 2 || value.length >= MAX_REQUIREMENTS || value.some((r) => r.text.toLowerCase() === t.toLowerCase())) return;
    onChange([...value, { id: newRequirementId(t, value.map((r) => r.id)), text: t, level: "required" }]);
  };
  const unused = SUGGESTIONS.filter((s) => !value.some((r) => r.text.toLowerCase() === s.toLowerCase()));
  return (
    <fieldset className="space-y-3 border-t pt-3">
      <legend className="text-sm font-semibold">Requirements for AI screening</legend>
      <p className="text-xs text-muted-foreground">
        Used only at stores where AI applicant screening is on. The AI checks each Required item against the applicant's
        resume facts and answers and marks it Meets, Not met or Unknown. Only Required items count toward the rating;
        Optional items are shown as evidence and never change it. With no Required items there's no rating.
        Nobody is rejected automatically. Keep them job-related.
      </p>
      {value.map((r, i) => (
        <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:border-0 sm:p-0">
          <Input className="col-span-2 min-w-0 sm:col-span-1" aria-label="Must-have" value={r.text} maxLength={120}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
          <select aria-label="Required or optional" className="h-10 min-w-0 rounded-md border bg-background px-2 text-sm sm:h-9" value={levelOf(r)}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, level: e.target.value as RequirementLevel } : x)))}>
            <option value="required">Required</option>
            <option value="nice">Optional (not scored)</option>
          </select>
          <Button type="button" size="icon" variant="ghost" className="size-10 shrink-0 sm:size-9" aria-label="Remove must-have" onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 /></Button>
        </div>
      ))}
      {value.length < MAX_REQUIREMENTS && (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <Input className="min-w-0" aria-label="New must-have" placeholder="e.g. Forklift certification" value={draft} maxLength={120}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(draft); setDraft(""); } }} />
          <Button type="button" variant="outline" onClick={() => { add(draft); setDraft(""); }}><Plus />Add</Button>
        </div>
      )}
      {unused.length > 0 && value.length < MAX_REQUIREMENTS && (
        <div className="flex flex-wrap gap-1.5">
          {unused.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="rounded-full border px-2.5 py-1 text-xs hover:bg-secondary">+ {s}</button>
          ))}
        </div>
      )}
    </fieldset>
  );
}
