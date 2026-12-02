/**
 * Per-group stage names: HR can rename stages and hide ones the group doesn't use
 * (Settings > Applicant routing, saved as messaging_settings.automations.stages). The stage
 * keys in the database never change, and timeline history keeps the built-in names, so
 * reports and rules keep working. Names apply in the signed-in app; applicant emails and the
 * applicant status page keep their own friendly wording. Pure, tested.
 */
import { z } from "zod";
import {
  ALL_STATUSES,
  BOARD_SHORT_LABEL,
  DEFAULT_BOARD_SHORT_LABEL,
  DEFAULT_STATUS_LABEL,
  STATUS_LABEL,
  type AppStatus,
} from "@/lib/jobs";

/** Stages a group may hide from pickers and the board (core stages always show). */
export const HIDEABLE_STAGES = ["interview_complete", "offer", "unqualified", "do_not_hire"] as const satisfies readonly AppStatus[];
export const MAX_STAGE_LABEL = 40;

export const stagesSchema = z.object({
  labels: z.record(z.string(), z.string().trim().max(MAX_STAGE_LABEL)).optional(),
  hidden: z.array(z.enum(HIDEABLE_STAGES)).optional(),
});
export type StageSettings = z.infer<typeof stagesSchema>;

export function stagesFrom(automations: unknown): StageSettings {
  const raw = automations && typeof automations === "object" ? (automations as Record<string, unknown>)["stages"] : undefined;
  const r = stagesSchema.safeParse(raw ?? {});
  return r.success ? r.data : {};
}

/** The group's name for a stage, or the built-in one. */
export function stageLabel(s: StageSettings, key: AppStatus) {
  return s.labels?.[key]?.trim() || DEFAULT_STATUS_LABEL[key];
}

/** Drops blank or unchanged names and unknown keys, so only real renames are saved. */
export function cleanStages(s: StageSettings): StageSettings {
  const labels: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.labels ?? {})) {
    if (!(ALL_STATUSES as readonly string[]).includes(k)) continue;
    const t = v.trim();
    if (t && t !== DEFAULT_STATUS_LABEL[k as AppStatus]) labels[k] = t;
  }
  const hidden = [...new Set(s.hidden ?? [])];
  return { ...(Object.keys(labels).length ? { labels } : {}), ...(hidden.length ? { hidden } : {}) };
}

/** Two stages can't share a name, or people couldn't tell them apart. */
export function stagesProblem(s: StageSettings): string | null {
  const seen = new Map<string, AppStatus>();
  for (const key of ALL_STATUSES) {
    const name = stageLabel(s, key).toLowerCase();
    const other = seen.get(name);
    if (other) return `"${stageLabel(s, key)}" is used for two stages. Pick a different name.`;
    seen.set(name, key);
  }
  return null;
}

let hidden = new Set<string>();
/** True when the group hides this stage (it still shows if someone is already in it). */
export const isHiddenStage = (key: string) => hidden.has(key);

/**
 * Applies a group's names in the signed-in app (called when the group's settings load).
 * Always starts from the built-in names, so switching groups never carries names over.
 */
export function applyStageSettings(s: StageSettings) {
  for (const key of ALL_STATUSES) {
    const custom = s.labels?.[key]?.trim();
    STATUS_LABEL[key] = custom || DEFAULT_STATUS_LABEL[key];
    const short = DEFAULT_BOARD_SHORT_LABEL[key];
    if (custom) BOARD_SHORT_LABEL[key] = custom;
    else if (short) BOARD_SHORT_LABEL[key] = short;
    else delete BOARD_SHORT_LABEL[key];
  }
  hidden = new Set(s.hidden ?? []);
}
