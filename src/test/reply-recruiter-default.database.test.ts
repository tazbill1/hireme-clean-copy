import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
const url = process.env["SUPABASE_DB_URL"];
const db = url ? postgres(url, { max: 1 }) : undefined;
const org = "200d55e0-bd51-48d5-8717-f6af356fc75f";
const job = "10000000-0000-0000-0000-000000000001", store = "10000000-0000-0000-0000-000000000002", recruiter = "10000000-0000-0000-0000-000000000003", member = "10000000-0000-0000-0000-000000000004";
beforeAll(async () => {
  if (!db) return;
  for (const t of ["jobs", "dealerships", "org_members", "org_member_scopes"]) await db.unsafe(`create temporary table if not exists qa_default_${t} (like public.${t} including defaults)`);
  await db.unsafe(`create or replace function pg_temp.qa_default_member(uuid,uuid) returns boolean language sql as 'select exists(select 1 from pg_temp.qa_default_org_members where org_id=$1 and user_id=$2)'; create or replace function pg_temp.qa_default_access(uuid,uuid,uuid) returns boolean language sql as 'select exists(select 1 from pg_temp.qa_default_org_members where org_id=$1 and user_id=$3)'; create or replace function pg_temp.qa_default_phone(text) returns text language sql as 'select regexp_replace(coalesce($1,''''),''[^0-9]'','''',''g'')'`);
  const [f] = await db`select pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace and proname='default_applicant_recruiter'`;
  if (!f) throw new Error("Recruiter default function missing");
  let sql = String(f["def"]).replaceAll("public.default_applicant_recruiter", "pg_temp.qa_default_choose").replace("SECURITY DEFINER", "SECURITY INVOKER").replaceAll("public.is_org_member", "pg_temp.qa_default_member").replaceAll("public.can_access_store", "pg_temp.qa_default_access").replaceAll("public.norm_phone", "pg_temp.qa_default_phone");
  for (const t of ["jobs", "dealerships", "org_members", "org_member_scopes"]) sql = sql.replaceAll(`public.${t}`, `pg_temp.qa_default_${t}`);
  await db.unsafe(sql);
});
afterAll(async () => { if (db) await db.end(); });
describe.skipIf(!db)("Recruiter defaults never guess (temporary ABC fixtures)", () => {
  async function scenario(fn: (tx: postgres.TransactionSql) => Promise<void>) {
    if (!db) return;
    try { await db.begin(async tx => {
      await tx`insert into pg_temp.qa_default_dealerships(id,org_id,name) values(${store},${org},'QA Store')`;
      await tx`insert into pg_temp.qa_default_jobs(id,org_id,dealership_id,title) values(${job},${org},${store},'QA Job')`;
      await tx`insert into pg_temp.qa_default_org_members(id,org_id,user_id,email,role,phone) values(${member},${org},${recruiter},'qa-hr@example.com','recruiter','+12025550188')`;
      await fn(tx); throw new Error("QA_ROLLBACK");
    }); } catch (e) { if (!(e instanceof Error) || e.message !== "QA_ROLLBACK") throw e; }
  }
  async function chosen(tx: postgres.TransactionSql) { const [r] = await tx`select pg_temp.qa_default_choose(${org},${job},${store}) id`; return r?.["id"]; }
  it("uses the job escalation account first", () => scenario(async tx => { await tx`update pg_temp.qa_default_jobs set escalation_user_id=${recruiter}`; expect(await chosen(tx)).toBe(recruiter); }));
  it("matches a unique escalation phone", () => scenario(async tx => { await tx`update pg_temp.qa_default_jobs set escalation_phone='+12025550188'`; expect(await chosen(tx)).toBe(recruiter); }));
  it("falls back to the store HR contact only when job contact is absent", () => scenario(async tx => { await tx`update pg_temp.qa_default_dealerships set escalation_name='qa-hr@example.com'`; expect(await chosen(tx)).toBe(recruiter); }));
  it("uses a unique store-scoped HR admin", () => scenario(async tx => { await tx`insert into pg_temp.qa_default_org_member_scopes(org_id,member_id,dealership_id) values(${org},${member},${store})`; expect(await chosen(tx)).toBe(recruiter); }));
  it("leaves an unmatched job contact unassigned rather than guessing", () => scenario(async tx => { await tx`update pg_temp.qa_default_jobs set escalation_name='Unknown QA'`; await tx`update pg_temp.qa_default_dealerships set escalation_name='qa-hr@example.com'`; expect(await chosen(tx)).toBeNull(); }));
  it("leaves missing contacts unassigned rather than picking group HR", () => scenario(async tx => { expect(await chosen(tx)).toBeNull(); }));
});