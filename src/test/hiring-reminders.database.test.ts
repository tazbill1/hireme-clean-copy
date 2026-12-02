import postgres from "postgres";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
const url = process.env["SUPABASE_DB_URL"];
const db = url ? postgres(url, { max: 1 }) : undefined;
const org = "200d55e0-bd51-48d5-8717-f6af356fc75f", uid = "11000000-0000-0000-0000-000000000001", app = "11000000-0000-0000-0000-000000000002", store = "11000000-0000-0000-0000-000000000003", job = "11000000-0000-0000-0000-000000000004", interview = "11000000-0000-0000-0000-000000000005";
const tables = ["org_members","dealerships","jobs","applications","messaging_settings","assistant_nudges","hiring_reminder_preferences","hiring_reminder_texts","hiring_reminder_items","hiring_reminder_replies","interviews","interview_scorecards","application_events","notifications"];
beforeAll(async () => {
  if (!db) return;
  for (const table of tables) { await db.unsafe(`create temporary table if not exists qa_rem_${table} (like public.${table} including defaults)`); await db.unsafe(`delete from pg_temp.qa_rem_${table}`); }
  await db.unsafe(`create unique index if not exists qa_rem_daily on qa_rem_hiring_reminder_texts(org_id,user_id,local_day); create unique index if not exists qa_rem_pref on qa_rem_hiring_reminder_preferences(org_id,user_id);`);
  await db.unsafe(`create unique index if not exists qa_rem_provider_reply on qa_rem_hiring_reminder_replies(org_id,provider_id) where provider_id is not null;`);
  await db.unsafe(`create or replace function pg_temp.qa_rem_build(uuid,uuid) returns void language sql as 'select'; create or replace function pg_temp.qa_rem_access(uuid,uuid) returns boolean language sql as 'select coalesce(current_setting(''qa.rem_allowed'',true),''true'')<>''false'''; create or replace function pg_temp.qa_rem_store(uuid,uuid,uuid) returns boolean language sql as 'select true'; create or replace function pg_temp.qa_rem_feedback(uuid,uuid,uuid) returns boolean language sql as 'select true';`);
  for (const helper of ["bulk_phone", "bulk_next_text_time"]) {
    const [row] = await db`select pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace and proname=${helper}`;
    await db.unsafe(String(row?.["def"]).replace(`public.${helper}`, `pg_temp.qa_rem_${helper}`));
  }
  for (const name of ["claim_hiring_reminder","execute_hiring_reminder_reply","apply_hiring_reminder_reply"]) {
    const [row] = await db`select pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace and proname=${name}`;
    let sql = String(row?.["def"]).replace(`public.${name}`,`pg_temp.qa_rem_${name}`).replace("SECURITY DEFINER","SECURITY INVOKER").replaceAll("public.build_assistant_nudges","pg_temp.qa_rem_build").replaceAll("public.can_access_application","pg_temp.qa_rem_access").replaceAll("public.can_access_store","pg_temp.qa_rem_store").replaceAll("public.can_interview_feedback","pg_temp.qa_rem_feedback");
    for (const helper of ["bulk_phone", "bulk_next_text_time"]) sql = sql.replaceAll(`public.${helper}`, `pg_temp.qa_rem_${helper}`);
    sql = sql.replaceAll("public.execute_hiring_reminder_reply", "pg_temp.qa_rem_execute_hiring_reminder_reply");
    // Whole identifiers avoid replacing the item table with the interview table prefix.
    for (const table of [...tables].sort((a,b)=>b.length-a.length)) sql=sql.replaceAll(new RegExp(`public\\.${table}\\b`,"g"),`pg_temp.qa_rem_${table}`);
    await db.unsafe(sql);
  }
});
afterAll(async () => { if (db) await db.end(); });
describe.skipIf(!db)("Hiring reminder SQL on temporary ABC fixtures", () => {
  async function scenario(test: (tx: postgres.TransactionSql) => Promise<void>) {
    if (!db) return;
    try { await db.begin(async tx => {
      await tx`insert into pg_temp.qa_rem_org_members(org_id,user_id,email,role,phone) values(${org},${uid},'qa@example.com','hiring_manager','+12025550180')`;
      await tx`insert into pg_temp.qa_rem_dealerships(id,org_id,name,timezone,sms_number) values(${store},${org},'QA Reminder Store','America/Chicago','+12025550181')`;
      await tx`insert into pg_temp.qa_rem_jobs(id,org_id,dealership_id,title,hiring_manager_user_id) values(${job},${org},${store},'QA Job',${uid})`;
      await tx`insert into pg_temp.qa_rem_applications(id,org_id,dealership_id,job_id,full_name,email,status) values(${app},${org},${store},${job},'QA Reminder Applicant','qa@example.com','interview_complete')`;
      await tx`insert into pg_temp.qa_rem_messaging_settings(org_id,mode) values(${org},'practice')`;
      await tx`insert into pg_temp.qa_rem_assistant_nudges(org_id,user_id,nudge_type,application_ids,job_ids,interview_ids,message,fingerprint) values(${org},${uid},'no_feedback',array[${app}::uuid],array[${job}::uuid],array[${interview}::uuid],'QA overdue','qa')`;
      await tx`insert into pg_temp.qa_rem_interviews(id,org_id,application_id,starts_at,duration_min) values(${interview},${org},${app},now()-interval '3 days',30)`;
      await test(tx); throw new Error("QA_ROLLBACK");
    }); } catch (e) { if (!(e instanceof Error) || e.message!=="QA_ROLLBACK") throw e; }
  }
  async function claim(tx: postgres.TransactionSql, at="2026-11-13T18:00:00Z") { const [r]=await tx`select pg_temp.qa_rem_claim_hiring_reminder(${org},${uid},${at}::timestamptz) id`; return r?.["id"]; }
  async function reply(tx: postgres.TransactionSql, body: string) { const [r]=await tx`select pg_temp.qa_rem_execute_hiring_reminder_reply(${org},'+12025550180','+12025550181',${body},'qa-provider') result`; return r?.["result"]; }
  it("claims at most one text per manager per local day",()=>scenario(async tx=>{ expect(await claim(tx)).toBeTruthy(); expect(await claim(tx)).toBeNull(); expect(await claim(tx,"2026-11-14T18:00:00Z")).toBeTruthy(); }));
  it("audits an applied Hire reply once with its exact outcome",()=>scenario(async tx=>{
    await claim(tx); await tx`update pg_temp.qa_rem_hiring_reminder_texts set status='simulated'`;
    const [result] = await tx`select pg_temp.qa_rem_apply_hiring_reminder_reply(${org},'+12025550180','+12025550181','1H','qa-audit-provider') result`;
    expect(result?.["result"]).toBe("Quick feedback saved: Hire");
    const [audit] = await tx`select body,outcome from pg_temp.qa_rem_hiring_reminder_replies`;
    expect(audit).toMatchObject({ body: "1H", outcome: "Quick feedback saved: Hire" });
    const [duplicate] = await tx`select pg_temp.qa_rem_apply_hiring_reminder_reply(${org},'+12025550180','+12025550181','1H','qa-audit-provider') result`;
    expect(duplicate?.["result"]).toBe("Reply already recorded");
    expect(await tx`select * from pg_temp.qa_rem_hiring_reminder_replies`).toHaveLength(1);
  }));
  it("does not claim outside ABC window or on Sunday",()=>scenario(async tx=>{ expect(await claim(tx,"2026-11-13T13:59:00Z")).toBeNull(); expect(await claim(tx,"2026-11-13T00:00:00Z")).toBeNull(); expect(await claim(tx,"2026-11-15T18:00:00Z")).toBeNull(); }));
  it("STOP REMINDERS disables only this manager's reminders",()=>scenario(async tx=>{ await claim(tx); await tx`update pg_temp.qa_rem_hiring_reminder_texts set status='simulated'`; expect(await reply(tx,"STOP REMINDERS")).toContain("turned off"); expect(await claim(tx,"2026-11-14T18:00:00Z")).toBeNull(); }));
  it("Hire quick feedback leaves the applicant stage unchanged and no candidate text exists",()=>scenario(async tx=>{ await claim(tx); await tx`update pg_temp.qa_rem_hiring_reminder_texts set status='simulated'`; expect(await reply(tx,"1H")).toBe("Quick feedback saved: Hire"); const [a]=await tx`select status from pg_temp.qa_rem_applications`; expect(a?.["status"]).toBe("interview_complete"); const [s]=await tx`select feedback_recommendation from pg_temp.qa_rem_interview_scorecards`; expect(s?.["feedback_recommendation"]).toBe("hire"); expect(await reply(tx,"1P")).toContain("already"); }));
  it("self-assignment only changes interviewer, not stage",()=>scenario(async tx=>{ await tx`update pg_temp.qa_rem_assistant_nudges set nudge_type='no_interviewer'`; await tx`update pg_temp.qa_rem_interviews set starts_at=now()+interval '12 hours'`; await claim(tx); await tx`update pg_temp.qa_rem_hiring_reminder_texts set status='simulated'`; expect(await reply(tx,"1I")).toContain("assigned as interviewer"); const [i]=await tx`select interviewer_user_id from pg_temp.qa_rem_interviews`; expect(i?.["interviewer_user_id"]).toBe(uid); }));
  it("lost access refuses reply and makes no feedback",()=>scenario(async tx=>{ await claim(tx); await tx`update pg_temp.qa_rem_hiring_reminder_texts set status='simulated'`; await tx`select set_config('qa.rem_allowed','false',true)`; expect(await reply(tx,"1H")).toContain("no longer available"); expect(await tx`select * from pg_temp.qa_rem_interview_scorecards`).toHaveLength(0); }));
  it("HR reply only creates an HR alert and leaves the stage unchanged",()=>scenario(async tx=>{ await tx`insert into pg_temp.qa_rem_org_members(org_id,user_id,email,role) values(${org},'11000000-0000-0000-0000-000000000009','qa-hr@example.com','recruiter')`; await claim(tx); await tx`update pg_temp.qa_rem_hiring_reminder_texts set status='simulated'`; expect(await reply(tx,"1R")).toBe("Flagged for HR follow-up"); expect(await tx`select * from pg_temp.qa_rem_notifications`).toHaveLength(1); const [a]=await tx`select status from pg_temp.qa_rem_applications`; expect(a?.["status"]).toBe("interview_complete"); }));
  it("does not guess an unassigned job manager",()=>scenario(async tx=>{ await tx`update pg_temp.qa_rem_jobs set hiring_manager_user_id=NULL`; expect(await claim(tx)).toBeNull(); }));
  it("claims the same job reminder for an opted-in group admin",()=>scenario(async tx=>{
    await tx`update pg_temp.qa_rem_org_members set role='group_admin'`;
    expect(await claim(tx)).toBeNull();
    await tx`insert into pg_temp.qa_rem_hiring_reminder_preferences(org_id,user_id,enabled) values(${org},${uid},true)`;
    expect(await claim(tx)).toBeTruthy();
    const [r]=await tx`select body,mode,user_id from pg_temp.qa_rem_hiring_reminder_texts`;
    expect(r?.['user_id']).toBe(uid);
    expect(r?.['mode']).toBe('practice');
    expect(r?.['body']).toContain('Feedback for QA Reminder Applicant');
  }));
});