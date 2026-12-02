import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
const url = process.env["SUPABASE_DB_URL"];
const db = url ? postgres(url, { max: 1 }) : undefined;
const org = "10000000-0000-0000-0000-000000000001", uid = "10000000-0000-0000-0000-000000000002", store = "10000000-0000-0000-0000-000000000003", job = "10000000-0000-0000-0000-000000000004", app = "10000000-0000-0000-0000-000000000005", iv = "10000000-0000-0000-0000-000000000006";
beforeAll(async () => {
  if (!db) return;
  for (const name of ["applications", "dealerships", "messages", "interviews", "interview_scorecards", "assistant_nudges"]) { await db.unsafe(`create temporary table if not exists ${name} (like public.${name} including defaults)`); await db.unsafe(`delete from pg_temp.${name}`); }
  await db`create unique index if not exists qa_nudge_identity on pg_temp.assistant_nudges(org_id,user_id,nudge_type,fingerprint)`;
  // A pooled connection may retain temporary helpers from another database test.
  // Use nudge-specific names so real permission helpers cannot collide with stubs.
  await db.unsafe(`create or replace function pg_temp.qa_nudge_is_org_member(uuid,uuid) returns boolean language sql as 'select true';
    create or replace function pg_temp.qa_nudge_can_assistant_action(uuid,uuid,text,jsonb,uuid) returns boolean language sql as 'select coalesce(current_setting(''qa.allowed'',true),''true'')<>''false''';
    create or replace function pg_temp.qa_nudge_can_interview_feedback(uuid,uuid,uuid) returns boolean language sql as 'select true';`);
  let sql = readFileSync("drizzle/migrations/0072_assistant_nudge_reconciliation.sql", "utf8").replace("SECURITY DEFINER", "SECURITY INVOKER");
  for (const name of ["is_org_member", "can_assistant_action", "can_interview_feedback"]) sql = sql.replaceAll(`public.${name}`, `pg_temp.qa_nudge_${name}`);
  for (const name of ["build_assistant_nudges", "applications", "dealerships", "messages", "interviews", "interview_scorecards", "assistant_nudges"]) sql = sql.replaceAll(`public.${name}`, `pg_temp.${name}`);
  await db.unsafe(sql);
});
afterAll(async () => { if (db) await db.end(); });
describe.skipIf(!db)("Nudge SQL thresholds and privacy (temporary fixtures only)", () => {
  async function scenario(test: (tx: postgres.TransactionSql) => Promise<void>) {
    if (!db) return;
    try { await db.begin(async (tx) => {
      await tx`insert into pg_temp.dealerships(id,org_id,name) values(${store},${org},'QA Store')`;
      await tx`insert into pg_temp.applications(id,org_id,dealership_id,job_id,full_name,email,created_at) values(${app},${org},${store},${job},'QA Nudge','qa@example.com',now())`;
      await test(tx); throw new Error("QA_ROLLBACK");
    }); } catch (e) { if (!(e instanceof Error) || e.message !== "QA_ROLLBACK") throw e; }
  }
  async function check(tx: postgres.TransactionSql, kind: string) {
    await tx`select pg_temp.build_assistant_nudges(${org},${uid})`;
    const rows = await tx`select * from pg_temp.assistant_nudges where active and nudge_type=${kind}`;
    return rows;
  }
  it("no contact begins at four days, not before", () => scenario(async (tx) => {
    await tx`update pg_temp.applications set created_at=now()-interval '95 hours'`; expect(await check(tx,"no_contact")).toHaveLength(0);
    await tx`update pg_temp.applications set created_at=now()-interval '96 hours'`; expect(await check(tx,"no_contact")).toHaveLength(1);
  }));
  it("new uncontacted begins at 24 hours and remains for older applicants", () => scenario(async (tx) => {
    await tx`update pg_temp.applications set created_at=now()-interval '23 hours'`; expect(await check(tx,"new_uncontacted")).toHaveLength(0);
    await tx`update pg_temp.applications set created_at=now()-interval '24 hours'`; expect(await check(tx,"new_uncontacted")).toHaveLength(1);
    await tx`update pg_temp.applications set created_at=now()-interval '5 days'`; expect(await check(tx,"new_uncontacted")).toHaveLength(1);
  }));
  it("pending offers require more than five days", () => scenario(async (tx) => {
    await tx`update pg_temp.applications set status='offer',status_changed_at=now()-interval '5 days'`; expect(await check(tx,"offer_pending")).toHaveLength(0);
    await tx`update pg_temp.applications set status_changed_at=now()-interval '5 days 1 second'`; expect(await check(tx,"offer_pending")).toHaveLength(1);
  }));
  it("missing interviewer is limited to the next 24 hours", () => scenario(async (tx) => {
    await tx`insert into pg_temp.interviews(id,org_id,application_id,starts_at) values(${iv},${org},${app},now()+interval '25 hours')`; expect(await check(tx,"no_interviewer")).toHaveLength(0);
    await tx`update pg_temp.interviews set starts_at=now()+interval '24 hours'`; expect(await check(tx,"no_interviewer")).toHaveLength(1);
    await tx`update pg_temp.interviews set status='cancelled'`; expect(await check(tx,"no_interviewer")).toHaveLength(0);
  }));
  it("missing feedback starts more than two days after the interview finishes", () => scenario(async (tx) => {
    await tx`insert into pg_temp.interviews(id,org_id,application_id,starts_at,duration_min) values(${iv},${org},${app},now()-interval '48 hours 30 minutes',30)`; expect(await check(tx,"no_feedback")).toHaveLength(0);
    await tx`update pg_temp.interviews set starts_at=starts_at-interval '1 second'`; expect(await check(tx,"no_feedback")).toHaveLength(1);
  }));
  it("unauthorized applicants produce no nudges", () => scenario(async (tx) => {
    await tx`update pg_temp.applications set created_at=now()-interval '6 days'`; await tx`select set_config('qa.allowed','false',true)`;
    expect(await check(tx,"no_contact")).toHaveLength(0);
  }));
  it("dismissed situations stay dismissed until their evidence changes", () => scenario(async (tx) => {
    await tx`update pg_temp.applications set created_at=now()-interval '6 days'`; const [original] = await check(tx,"no_contact");
    await tx`update pg_temp.assistant_nudges set status='dismissed'`; const [same] = await check(tx,"no_contact"); expect(same?.["id"]).toBe(original?.["id"]); expect(same?.["status"]).toBe("dismissed");
    await tx`update pg_temp.applications set created_at=created_at-interval '1 day'`; const [changed] = await check(tx,"no_contact"); expect(changed?.["id"]).not.toBe(original?.["id"]); expect(changed?.["status"]).toBe("new");
  }));
  it("one-day snoozes stay hidden until expiry", () => scenario(async (tx) => {
    await tx`update pg_temp.applications set created_at=now()-interval '6 days'`; await check(tx,"no_contact");
    await tx`update pg_temp.assistant_nudges set status='snoozed',snooze_until=now()+interval '1 day'`; expect((await check(tx,"no_contact"))[0]?.["status"]).toBe("snoozed");
    await tx`update pg_temp.assistant_nudges set snooze_until=now()`; expect((await check(tx,"no_contact"))[0]?.["status"]).toBe("new");
  }));
});