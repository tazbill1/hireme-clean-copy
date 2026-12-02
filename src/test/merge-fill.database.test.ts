import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
const url = process.env["SUPABASE_DB_URL"];
const db = url ? postgres(url, { max: 1, prepare: false }) : undefined;
const org = "19000000-0000-4000-8000-000000000001", otherOrg = "19000000-0000-4000-8000-000000000002";
const keep = "19000000-0000-4000-8000-000000000003", other = "19000000-0000-4000-8000-000000000004", dup = "19000000-0000-4000-8000-000000000005";
const tables = ["applications", "possible_duplicates", "application_events", "messages", "interviews", "interview_scorecards", "offers", "notifications", "retention_checkins", "referral_bonuses", "referral_drawing_entries", "applicant_consents", "adverse_actions", "interview_recordings", "onboarding_checklists"];
async function setup(tx: postgres.TransactionSql) {
  for (const table of tables) {
    await tx.unsafe(`CREATE TEMP TABLE IF NOT EXISTS mergeqa_${table} (LIKE public.${table} INCLUDING DEFAULTS)`);
    await tx.unsafe(`DELETE FROM pg_temp.mergeqa_${table}`);
  }
  await tx.unsafe(`CREATE OR REPLACE FUNCTION pg_temp.mergeqa_uid() RETURNS uuid LANGUAGE sql AS 'SELECT ''19000000-0000-4000-8000-000000000006''::uuid';
  CREATE OR REPLACE FUNCTION pg_temp.mergeqa_can_post_jobs(uuid,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT $1 = ''${org}''::uuid AND current_setting(''qa.merge.allowed'', true) = ''yes''';`);
  const migration = readFileSync("drizzle/migrations/0092_merge_duplicate_fill_missing_ai_details.sql", "utf8");
  const sql = migration.replaceAll("public.", "pg_temp.mergeqa_")
    .replaceAll("auth.uid()", "pg_temp.mergeqa_uid()")
    .replace("SECURITY DEFINER", "SECURITY INVOKER")
    .replace("ai_summary = coalesce(nullif(btrim(k.ai_summary), ''), o.ai_summary)", "ai_summary = coalesce(case when nullif(btrim(k.ai_summary), '') is not null then k.ai_summary end, o.ai_summary)");
  await tx.unsafe(sql);
}
afterAll(async () => { if (db) await db.end(); });
async function scenario(test: (tx: postgres.TransactionSql) => Promise<void>, kept: { profile?: postgres.JSONValue; summary?: string | null; fit?: postgres.JSONValue; resume?: string | null } = {}, duplicateOrg = org, allowed = true) {
  if (!db) return;
  try {
    await db.begin(async tx => {
      await setup(tx);
      await tx`select set_config('qa.merge.allowed', ${allowed ? "yes" : "no"}, true)`;
      await tx`insert into pg_temp.mergeqa_applications(id,org_id,job_id,dealership_id,full_name,email,status,profile,ai_summary,ai_fit,resume_path) values
        (${keep},${org},${keep},${keep},'QA Kept','kept@example.com','new',${tx.json(kept.profile ?? {})},${kept.summary ?? null},${kept.fit == null ? null : tx.json(kept.fit)},${kept.resume ?? null}),
        (${other},${duplicateOrg},${keep},${keep},'QA Duplicate','duplicate@example.com','new','{"resume":{"status":"read"},"skills":["ASE"]}','Duplicate summary','{"score":95}','org/duplicate/resume.pdf')`;
      await tx`insert into pg_temp.mergeqa_possible_duplicates(id,org_id,record_a_type,record_a_id,record_b_type,record_b_id,status,match_reason) values (${dup},${org},'application',${keep},'application',${other},'open','email')`;
      await test(tx);
      throw new Error("MERGE_TEST_ROLLBACK");
    });
  } catch (error) { if (!(error instanceof Error) || error.message !== "MERGE_TEST_ROLLBACK") throw error; }
}
describe.skipIf(!db)("duplicate merge fill-empty rules, isolated rolled-back tables only", () => {
  it("carries profile, summary, fit and resume when the kept values are empty", () => scenario(async tx => {
    await tx`select pg_temp.mergeqa_merge_duplicate(${dup},${keep})`;
    const [row] = await tx`select profile,ai_summary,ai_fit,resume_path from pg_temp.mergeqa_applications where id=${keep}`;
    expect(row?.["profile"]).toEqual({ resume: { status: "read" }, skills: ["ASE"] });
    expect(row?.["ai_summary"]).toBe("Duplicate summary"); expect(row?.["ai_fit"]).toEqual({ score: 95 });
    expect(row?.["resume_path"]).toBe("org/duplicate/resume.pdf");
    const [counts] = await tx`select (select count(*) from pg_temp.mergeqa_messages)::int messages, (select count(*) from pg_temp.mergeqa_application_events where kind='merge')::int events`;
    expect(counts?.["messages"]).toBe(0); expect(counts?.["events"]).toBe(1);
  }));
  it("never overwrites any nonempty kept value, including summary spacing", () => scenario(async tx => {
    await tx`select pg_temp.mergeqa_merge_duplicate(${dup},${keep})`;
    const [row] = await tx`select profile,ai_summary,ai_fit,resume_path from pg_temp.mergeqa_applications where id=${keep}`;
    expect(row?.["profile"]).toEqual({ skills: ["CDK"] }); expect(row?.["ai_summary"]).toBe("  Existing summary  ");
    expect(row?.["ai_fit"]).toEqual({ score: 35 }); expect(row?.["resume_path"]).toBe("org/kept/resume.pdf");
  }, { profile: { skills: ["CDK"] }, summary: "  Existing summary  ", fit: { score: 35 }, resume: "org/kept/resume.pdf" }));
  it("rejects a duplicate in another org", () => scenario(async tx => {
    await expect(tx`select pg_temp.mergeqa_merge_duplicate(${dup},${keep})`).rejects.toThrow("Both records must be in this group");
  }, {}, otherOrg));
  it("keeps HR permission checks", () => scenario(async tx => {
    await expect(tx`select pg_temp.mergeqa_merge_duplicate(${dup},${keep})`).rejects.toThrow("Only HR");
  }, {}, org, false));
});