import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
const url = process.env['SUPABASE_DB_URL'];
const db = url ? postgres(url, { max: 1 }) : undefined;
const org='20000000-0000-0000-0000-000000000001', other='20000000-0000-0000-0000-000000000002', uid='20000000-0000-0000-0000-000000000003', job='20000000-0000-0000-0000-000000000004', app='20000000-0000-0000-0000-000000000005';
beforeAll(async()=>{
 if(!db)return;
 await db.unsafe(`create temporary table if not exists phase2_org_members(org_id uuid,user_id uuid,role text,divisions text[]);
 create temporary table if not exists phase2_jobs(id uuid,org_id uuid,division text);
 create temporary table if not exists phase2_applications(id uuid,org_id uuid,job_id uuid,dealership_id uuid,status text,created_at timestamptz);
 create temporary table if not exists phase2_messaging_settings(org_id uuid,automations jsonb);
 create temporary table if not exists phase2_application_events(org_id uuid,application_id uuid,kind text);
 create or replace function pg_temp.phase2_uid() returns uuid language sql as 'select nullif(current_setting(''qa.phase2_uid'',true),'''')::uuid';
 create or replace function pg_temp.phase2_is_platform_admin(uuid) returns boolean language sql as 'select false';
 create or replace function pg_temp.phase2_is_org_member(uuid,uuid) returns boolean language sql as 'select exists(select 1 from pg_temp.phase2_org_members where org_id=$1 and user_id=$2)';
 create or replace function pg_temp.phase2_can_post_jobs(uuid,uuid) returns boolean language sql as 'select exists(select 1 from pg_temp.phase2_org_members where org_id=$1 and user_id=$2 and role in (''group_admin'',''recruiter''))';`);
 await db.unsafe(`delete from pg_temp.phase2_application_events; delete from pg_temp.phase2_applications; delete from pg_temp.phase2_messaging_settings; delete from pg_temp.phase2_jobs; delete from pg_temp.phase2_org_members;`);
 const source=readFileSync('drizzle/migrations/0087_division_access_hr_approval_recruiter_holds.sql','utf8');
 for(const name of ['can_access_division','guard_hr_approval','guard_approval_events','application_with_recruiter']){
  const match=source.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`));
  if(!match)throw new Error('Missing tested function');
  let sql=match[0].replaceAll('public.','pg_temp.phase2_').replaceAll('auth.uid()','pg_temp.phase2_uid()').replace('SECURITY DEFINER','SECURITY INVOKER');
  await db.unsafe(sql);
 }
 await db.unsafe(`drop trigger if exists phase2_hr on pg_temp.phase2_applications; drop trigger if exists phase2_approval on pg_temp.phase2_application_events; create trigger phase2_hr before insert or update of status on pg_temp.phase2_applications for each row execute function pg_temp.phase2_guard_hr_approval();
 create trigger phase2_approval before insert or update or delete on pg_temp.phase2_application_events for each row execute function pg_temp.phase2_guard_approval_events();`);
});
afterAll(async()=>{if(db)await db.end();});
async function scenario(test:(tx:postgres.TransactionSql)=>Promise<void>){
 if(!db)return;
 try{await db.begin(async tx=>{
  await tx`select set_config('qa.phase2_uid',${uid},true)`;
  await tx`insert into pg_temp.phase2_org_members values(${org},${uid},'dealer_manager',array['fixed_ops'])`;
  await tx`insert into pg_temp.phase2_jobs values(${job},${org},'fixed_ops')`;
  await tx`insert into pg_temp.phase2_messaging_settings values(${org},'{"approvals":{"offers":true},"routing":{"screenFirst":{"mode":"recruiter"}}}')`;
  await tx`insert into pg_temp.phase2_applications values(${app},${org},${job},null,'new',now())`;
  await test(tx);throw new Error('PHASE2_ROLLBACK');
 });}catch(e){if(!(e instanceof Error)||e.message!=='PHASE2_ROLLBACK')throw e;}
}
async function division(tx:postgres.TransactionSql,o=org){const [r]=await tx`select pg_temp.phase2_can_access_division(${o},${job},${uid}) allowed`;return r?.['allowed'];}
async function held(tx:postgres.TransactionSql){const [r]=await tx`select pg_temp.phase2_application_with_recruiter(${app}) held`;return r?.['held'];}
describe.skipIf(!db)('Phase 2 database safeguards (temporary fixtures only)',()=>{
 it('allows an assigned division',()=>scenario(async tx=>{expect(await division(tx)).toBe(true);}));
 it('denies a different division',()=>scenario(async tx=>{await tx`update pg_temp.phase2_jobs set division='variable'`;expect(await division(tx)).toBe(false);}));
 it('empty divisions preserve all-division access',()=>scenario(async tx=>{await tx`update pg_temp.phase2_org_members set divisions=null`;await tx`update pg_temp.phase2_jobs set division='variable'`;expect(await division(tx)).toBe(true);}));
 it('denies cross-org job access',()=>scenario(async tx=>{expect(await division(tx,other)).toBe(false);}));
 it('group admins are not department restricted',()=>scenario(async tx=>{await tx`update pg_temp.phase2_org_members set role='group_admin'`;await tx`update pg_temp.phase2_jobs set division='variable'`;expect(await division(tx)).toBe(true);}));
 it('blocks inserting an unapproved offer',()=>scenario(async tx=>{await expect(tx.savepoint(async q=>{await q`insert into pg_temp.phase2_applications values(${job},${org},${job},null,'offer',now())`;})).rejects.toThrow('HR needs to approve');}));
 it('blocks moving an unapproved applicant to hired',()=>scenario(async tx=>{await expect(tx.savepoint(async q=>{await q`update pg_temp.phase2_applications set status='hired'`;})).rejects.toThrow('HR needs to approve');}));
 it('blocks changing a normal event into approval',()=>scenario(async tx=>{await tx`insert into pg_temp.phase2_application_events values(${org},${app},'note')`;await expect(tx.savepoint(async q=>{await q`update pg_temp.phase2_application_events set kind='offer_approved'`;})).rejects.toThrow('Only HR');}));
 it('HR approval permits a subsequent manager offer',()=>scenario(async tx=>{await tx`update pg_temp.phase2_org_members set role='recruiter'`;await tx`insert into pg_temp.phase2_application_events values(${org},${app},'offer_approved')`;await tx`update pg_temp.phase2_org_members set role='dealer_manager'`;await tx`update pg_temp.phase2_applications set status='offer'`;const [r]=await tx`select status from pg_temp.phase2_applications`;expect(r?.['status']).toBe('offer');}));
 it('approval evidence cannot be overwritten',()=>scenario(async tx=>{await tx`update pg_temp.phase2_org_members set role='recruiter'`;await tx`insert into pg_temp.phase2_application_events values(${org},${app},'offer_approved')`;await expect(tx.savepoint(async q=>{await q`update pg_temp.phase2_application_events set kind='note'`;})).rejects.toThrow('cannot be changed');}));
 it('holds new applicants until recruiter handoff',()=>scenario(async tx=>{expect(await held(tx)).toBe(true);await tx`insert into pg_temp.phase2_application_events values(${org},${app},'handoff')`;expect(await held(tx)).toBe(false);}));
 it('later stages are not held',()=>scenario(async tx=>{await tx`update pg_temp.phase2_applications set status='interview'`;expect(await held(tx)).toBe(false);}));
 it('job overrides take priority over group routing',()=>scenario(async tx=>{await tx`update pg_temp.phase2_messaging_settings set automations=jsonb_set(automations,'{routing,jobs}',jsonb_build_object(${job}::text,jsonb_build_object('mode','manager')))`;expect(await held(tx)).toBe(false);}));
 it('applicants predating activation are not held',()=>scenario(async tx=>{await tx`update pg_temp.phase2_messaging_settings set automations=jsonb_set(automations,'{routing,screenFirst,since}',to_jsonb((now()+interval '1 day')::text))`;expect(await held(tx)).toBe(false);}));
});
