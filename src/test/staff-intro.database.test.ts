import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const connection = process.env["SUPABASE_DB_URL"] ? postgres(process.env["SUPABASE_DB_URL"] ?? "", { max: 1 }) : undefined;
let db: postgres.ReservedSql | undefined;
const org = "200d55e0-bd51-48d5-8717-f6af356fc75f";
const user = "9de8ed52-5988-479c-b515-80b317c4e734";
const store = "55555555-1111-4111-8111-111111111111";
const tables = ["org_members", "messaging_settings", "dealerships", "sms_opt_outs", "sms_service_outbox", "sms_staff_challenges"];
beforeAll(async () => {
  if (connection) { db = await connection.reserve(); await db.unsafe("BEGIN"); }
  if (!db) return;
  for (const table of tables) await db.unsafe(`drop table if exists pg_temp.intro_${table}; create temporary table intro_${table} (like public.${table} including defaults including indexes)`);
  await db.unsafe(`create or replace function pg_temp.intro_access(uuid,uuid,uuid) returns boolean language sql as 'select true'`);
  for (const name of ["bulk_phone", "queue_staff_penny_intro", "finish_staff_sms_verification"]) {
    const [row] = await db`select pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace and proname=${name}`;
    let sql = String(row?.["def"]).replace(`public.${name}`, `pg_temp.intro_${name}`).replace("SECURITY DEFINER", "SECURITY INVOKER").replaceAll("public.can_access_store", "pg_temp.intro_access").replaceAll("public.bulk_phone", "pg_temp.intro_bulk_phone");
    for (const table of tables) sql = sql.replaceAll(`public.${table}`, `pg_temp.intro_${table}`);
    await db.unsafe(sql);
  }
  await db.unsafe(`create trigger intro_queue after update on pg_temp.intro_org_members for each row execute function pg_temp.intro_queue_staff_penny_intro()`);
});
afterAll(async () => { if (db) { await db.unsafe("ROLLBACK"); db.release(); } if (connection) await connection.end(); });
async function fixture(mode = "live", enabled = true, verified = false) {
  if (!db) return;
  for (const table of tables) await db.unsafe(`delete from pg_temp.intro_${table}`);
  await db`insert into pg_temp.intro_messaging_settings(org_id,mode) values(${org},${mode})`;
  await db`insert into pg_temp.intro_dealerships(id,org_id,name,sms_number) values(${store},${org},'QA intro store','+12025550196')`;
  await db`insert into pg_temp.intro_org_members(org_id,user_id,email,role,phone,sms_phone_verified,ask_by_text_enabled,sms_verified_phone,sms_verification_mode) values(${org},${user},'qa-intro@example.com','dealer_manager','+12025550198',${verified},${enabled},'+12025550198',${mode})`;
}
describe.skipIf(!connection)("One-time introduction on temporary database fixtures (no provider)", () => {
  it("queues after the existing Live verification succeeds with Ask on", async () => {
    if (!db) return;
    await fixture();
    await db`insert into pg_temp.intro_sms_staff_challenges(org_id,user_id,phone,code_hash,mode,expires_at) values(${org},${user},'+12025550198','hash','live',now()+interval '10 minutes')`;
    await db`insert into pg_temp.intro_sms_service_outbox(org_id,user_id,store_id,to_phone,body,purpose,mode,status) values(${org},${user},${store},'+12025550198','QA code','staff_verification','live','sent')`;
    const [result] = await db`select pg_temp.intro_finish_staff_sms_verification(${org},${user},'hash') ok`;
    expect(result?.["ok"]).toBe(true);
    const [intro] = await db`select org_id,user_id,store_id,status from pg_temp.intro_sms_service_outbox where is_staff_intro`;
    expect(intro).toMatchObject({ org_id: org, user_id: user, store_id: store, status: "queued" });
  });
  it("does not duplicate after toggling, changing phone, or re-verifying", async () => {
    if (!db) return;
    await fixture();
    await db`update pg_temp.intro_org_members set sms_phone_verified=true`;
    await db`update pg_temp.intro_org_members set ask_by_text_enabled=false`;
    await db`update pg_temp.intro_org_members set phone='+12025550199',sms_verified_phone='+12025550199',sms_phone_verified=false`;
    await db`update pg_temp.intro_org_members set sms_phone_verified=true,ask_by_text_enabled=true`;
    const [row] = await db`select count(*)::int n from pg_temp.intro_sms_service_outbox where is_staff_intro`;
    expect(row?.["n"]).toBe(1);
  });
  it("does not queue until both verified and Ask on", async () => {
    if (!db) return;
    await fixture("live", false);
    await db`update pg_temp.intro_org_members set sms_phone_verified=true`;
    const [before] = await db`select count(*)::int n from pg_temp.intro_sms_service_outbox`;
    expect(before?.["n"]).toBe(0);
    await db`update pg_temp.intro_org_members set ask_by_text_enabled=true`;
    const [after] = await db`select count(*)::int n from pg_temp.intro_sms_service_outbox`;
    expect(after?.["n"]).toBe(1);
  });
  it("records Demo as simulated without consuming the Live introduction", async () => {
    if (!db) return;
    await fixture("practice");
    await db`update pg_temp.intro_org_members set sms_phone_verified=true`;
    const [demo] = await db`select status,delivery_label from pg_temp.intro_sms_service_outbox`;
    expect(demo).toMatchObject({ status: "simulated", delivery_label: "Sent (demo)" });
    await db`update pg_temp.intro_messaging_settings set mode='live'`;
    await db`update pg_temp.intro_org_members set sms_verification_mode='live'`;
    const [live] = await db`select count(*)::int n from pg_temp.intro_sms_service_outbox where is_staff_intro and mode='live'`;
    expect(live?.["n"]).toBe(1);
  });
  it("honors STOP even for a verified enabled user", async () => {
    if (!db) return;
    await fixture();
    await db`insert into pg_temp.intro_sms_opt_outs(org_id,phone) values(${org},'+12025550198')`;
    await db`update pg_temp.intro_org_members set sms_phone_verified=true`;
    const [row] = await db`select count(*)::int n from pg_temp.intro_sms_service_outbox`;
    expect(row?.["n"]).toBe(0);
  });
  it("does not let Demo verification authorize a Live introduction", async () => {
    if (!db) return;
    await fixture();
    await db`update pg_temp.intro_org_members set sms_phone_verified=true,sms_verification_mode='practice'`;
    const [row] = await db`select count(*)::int n from pg_temp.intro_sms_service_outbox`;
    expect(row?.["n"]).toBe(0);
  });
  it("never borrows a store number from another org", async () => {
    if (!db) return;
    await fixture();
    await db`update pg_temp.intro_dealerships set org_id='00000000-0000-0000-0000-000000000001'`;
    await db`update pg_temp.intro_org_members set sms_phone_verified=true`;
    const [row] = await db`select count(*)::int n from pg_temp.intro_sms_service_outbox`;
    expect(row?.["n"]).toBe(0);
  });
});