import { beforeAll, afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
const url = process.env["SUPABASE_DB_URL"];
const db = url ? postgres(url, { max: 1 }) : undefined;
const org = "200d55e0-bd51-48d5-8717-f6af356fc75f", app = "10000000-0000-0000-0000-000000000001", owner = "10000000-0000-0000-0000-000000000002";
beforeAll(async () => {
  if (!db) return;
  for (const t of ["applications", "messages"]) await db.unsafe(`create temporary table if not exists qa_reply_${t} (like public.${t} including defaults)`);
  await db.unsafe(`create or replace function pg_temp.qa_reply_member(uuid,uuid) returns boolean language sql as 'select coalesce(current_setting(''qa.reply_access'',true),''true'')<>''false'''; create or replace function pg_temp.qa_reply_access(uuid,uuid) returns boolean language sql as 'select coalesce(current_setting(''qa.reply_access'',true),''true'')<>''false''';`);
  const functions = await db`select proname,pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace and proname in ('mark_inbound_unread','read_applicant_replies','save_applicant_inbound','claim_reply_alert')`;
  for (const f of functions) {
    let sql = String(f["def"]).replace("SECURITY DEFINER", "SECURITY INVOKER").replaceAll("auth.uid()", "nullif(current_setting('qa.reply_uid',true),'')::uuid").replaceAll("public.applications", "pg_temp.qa_reply_applications").replaceAll("public.messages", "pg_temp.qa_reply_messages").replaceAll("public.is_org_member", "pg_temp.qa_reply_member").replaceAll("public.can_access_application", "pg_temp.qa_reply_access");
    for (const fn of ["mark_inbound_unread", "read_applicant_replies", "save_applicant_inbound", "claim_reply_alert"]) sql = sql.replaceAll(`public.${fn}`, `pg_temp.qa_reply_${fn}`);
    await db.unsafe(sql);
  }
  await db.unsafe(`drop trigger if exists qa_reply_unread on pg_temp.qa_reply_messages; create trigger qa_reply_unread before insert on pg_temp.qa_reply_messages for each row execute function pg_temp.qa_reply_mark_inbound_unread()`);
});
afterAll(async () => { if (db) await db.end(); });
describe.skipIf(!db)("Reply ownership guards (temporary rows, rollback)", () => {
  async function scenario(fn: (tx: postgres.TransactionSql) => Promise<void>) {
    if (!db) return;
    try { await db.begin(async tx => {
      await tx`delete from pg_temp.qa_reply_messages`; await tx`delete from pg_temp.qa_reply_applications`;
      await tx`insert into pg_temp.qa_reply_applications(id,org_id,job_id,dealership_id,full_name,email,assigned_recruiter) values(${app},${org},${app},${app},'QA Reply','qa@example.com',${owner})`;
      await tx`select set_config('qa.reply_uid',${owner},true),set_config('qa.reply_access','true',true)`;
      await fn(tx); throw new Error("QA_ROLLBACK");
    }); } catch (e) { if (!(e instanceof Error) || e.message !== "QA_ROLLBACK") throw e; }
  }
  async function inbound(tx: postgres.TransactionSql, channel = "sms", provider = "QA1") {
    const [r] = await tx`select pg_temp.qa_reply_save_applicant_inbound(${org},${app},'candidate',${channel},'QA reply','reply',${provider},'qa@example.com','team@example.com','QA Reply',null) id`; return r?.["id"];
  }
  it("both SMS and email are unread for the assigned recruiter", () => scenario(async tx => {
    await inbound(tx); await inbound(tx, "email", "QA2"); const rows = await tx`select unread_for,read_at from pg_temp.qa_reply_messages`; expect(rows).toHaveLength(2); expect(rows.every(r => r["unread_for"] === owner && r["read_at"] === null)).toBe(true);
  }));
  it("provider retries save only one message", () => scenario(async tx => { expect(await inbound(tx)).toBeTruthy(); expect(await inbound(tx)).toBeNull(); const [r] = await tx`select count(*) n from pg_temp.qa_reply_messages`; expect(Number(r?.["n"])).toBe(1); }));
  it("opening marks only loaded replies read, leaving newer replies unread", () => scenario(async tx => {
    const id = await inbound(tx); await inbound(tx, "sms", "QA2"); const [r] = await tx`select pg_temp.qa_reply_read_applicant_replies(${org},${app},array[${id}::uuid]) n`; expect(r?.["n"]).toBe(1); const rows = await tx`select id,read_at from pg_temp.qa_reply_messages`; expect(rows.find(r => r["id"] !== id)?.["read_at"]).toBeNull();
  }));
  it("another user cannot clear the owner's unread replies", () => scenario(async tx => {
    const id = await inbound(tx); await tx`select set_config('qa.reply_uid','10000000-0000-0000-0000-000000000003',true)`; const [r] = await tx`select pg_temp.qa_reply_read_applicant_replies(${org},${app},array[${id}::uuid]) n`; expect(r?.["n"]).toBe(0);
  }));
  it("alert claims prevent duplicates", () => scenario(async tx => {
    const id = await inbound(tx); const [first] = await tx`select pg_temp.qa_reply_claim_reply_alert(${org},${app},${id}) ok`; const [second] = await tx`select pg_temp.qa_reply_claim_reply_alert(${org},${app},${id}) ok`; expect(first?.["ok"]).toBe(true); expect(second?.["ok"]).toBe(false);
  }));
});