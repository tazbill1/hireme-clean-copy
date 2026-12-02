import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
const url = process.env["SUPABASE_DB_URL"];
const db = url ? postgres(url, { max: 1 }) : undefined;
afterAll(async () => { if (db) await db.end(); });
const names = ["is_platform_admin", "has_org_role", "is_org_member", "can_access_store", "can_access_application", "can_post_jobs", "can_interview_feedback", "can_assistant_action", "guard_assistant_action", "add_applicant_note", "confirm_assistant_action", "finish_assistant_text", "guard_assistant_plan_link", "create_assistant_plan", "approve_assistant_plan", "run_assistant_plan_step", "refresh_assistant_plan"];
beforeAll(async () => {
  if (!db) return;
  for (const table of ["applications", "assistant_actions", "application_events", "interviews", "assistant_plans"]) {
    await db.unsafe(`create temporary table if not exists ${table} (like public.${table} including defaults)`);
    await db.unsafe(`delete from pg_temp.${table}`);
  }
  await db`insert into pg_temp.applications select * from public.applications where id='5a2e7644-669f-4948-8620-06c563eac50b'`;
  const functions = await db`select proname,pg_get_functiondef(oid) definition from pg_proc where pronamespace='public'::regnamespace and proname=any(${names})`;
  for (const name of names) {
    const fn = functions.find((f) => f["proname"] === name);
    if (!fn) throw new Error(`Missing ${name}`);
    let definition = String(fn["definition"]).replace("SECURITY DEFINER", "SECURITY INVOKER")
      .replaceAll("auth.uid()", "nullif(current_setting('request.jwt.claim.sub',true),'')::uuid");
    for (const helper of names) definition = definition.replaceAll(`public.${helper}`, `pg_temp.${helper}`);
    for (const table of ["applications", "assistant_actions", "application_events", "interviews", "assistant_plans"]) definition = definition.replaceAll(`public.${table}`, `pg_temp.${table}`);
    await db.unsafe(definition);
  }
  await db`drop trigger if exists guard_actions on pg_temp.assistant_actions`;
  await db`create trigger guard_actions before insert or update on pg_temp.assistant_actions for each row execute function pg_temp.guard_assistant_action()`;
  await db`drop trigger if exists guard_plan_links on pg_temp.assistant_actions`;
  await db`create trigger guard_plan_links before insert or update on pg_temp.assistant_actions for each row execute function pg_temp.guard_assistant_plan_link()`;
});

describe.skipIf(!db)("Assistant action database guards (rollback only)", () => {
  async function scenario(role: string, assigned: boolean, test: (tx: postgres.TransactionSql, org: string, uid: string) => Promise<void>) {
    if (!db) return;
    try { await db.begin(async (tx) => {
      const [app] = await tx`select org_id,dealership_id from pg_temp.applications limit 1`;
      if (!app) throw new Error("Missing QA fixture");
      const org = String(app["org_id"]), uid = crypto.randomUUID();
      const [member] = await tx`insert into public.org_members(org_id,user_id,role) values(${org},${uid},${role}) returning id`;
      if (assigned && member) await tx`insert into public.org_member_scopes(org_id,member_id,dealership_id) values(${org},${member["id"]},${app["dealership_id"]})`;
      await tx`select set_config('request.jwt.claim.sub',${uid},true),set_config('request.jwt.claims',${JSON.stringify({ sub: uid, email: "qa@example.com" })},true)`;
      await test(tx, org, uid);
      throw new Error("ROLLBACK_QA");
    }); } catch (e) { if (!(e instanceof Error) || e.message !== "ROLLBACK_QA") throw e; }
  }
  const app = "5a2e7644-669f-4948-8620-06c563eac50b";
  for (const [role, assigned, expected] of [["group_admin",false,true],["recruiter",false,true],["dealer_manager",true,true],["hiring_manager",true,true],["dealer_manager",false,false],["hiring_manager",false,false]] as const) {
    it(`${role} assigned=${assigned}: existing store permissions`, () => scenario(role,assigned,async (tx,org,uid) => {
      const [result] = await tx`select pg_temp.can_assistant_action(${org},${app},'note','{}'::jsonb,${uid}) allowed`;
      expect(result?.["allowed"]).toBe(expected);
      const [cross] = await tx`select pg_temp.can_assistant_action(${crypto.randomUUID()},${app},'note','{}'::jsonb,${uid}) allowed`;
      expect(cross?.["allowed"]).toBe(false);
    }));
  }
  it("Do Not Hire remains HR-only", () => scenario("hiring_manager",true,async(tx,org,uid) => {
    const [r] = await tx`select pg_temp.can_assistant_action(${org},${app},'stage','{"to":"do_not_hire"}'::jsonb,${uid}) allowed`;
    expect(r?.["allowed"]).toBe(false);
  }));
  async function proposal(tx: postgres.TransactionSql, org: string, uid: string, kind: string, details: Record<string, unknown>) {
    const [row] = await tx`insert into pg_temp.assistant_actions(org_id,requested_by,requester_name,action_type,application_id,details) values(${org},${uid},'QA User',${kind},${app},${tx.json({ description: "QA action", ...details })}) returning id`;
    if (!row) throw new Error("Missing action");
    return String(row["id"]);
  }
  it("Cancel never appends a note; repeated confirmation stays cancelled", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"note",{text:"Cancelled QA"});
    const [r]=await tx`select (pg_temp.confirm_assistant_action(${org},${id},true,false)).status status`;
    expect(r?.["status"]).toBe("cancelled");
    const [retry]=await tx`select (pg_temp.confirm_assistant_action(${org},${id},false,false)).status status`;
    expect(retry?.["status"]).toBe("cancelled");
    const [count]=await tx`select count(*) n from pg_temp.application_events`;
    expect(Number(count?.["n"])).toBe(0);
  }));
  it("Confirmed note and Penny attribution appear only once", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"note",{text:"Atomic QA note"});
    await tx`select pg_temp.confirm_assistant_action(${org},${id},false,false)`;
    await tx`select pg_temp.confirm_assistant_action(${org},${id},false,false)`;
    const events=await tx`select message from pg_temp.application_events`;
    expect(events.filter((e)=>e["message"]==="Atomic QA note")).toHaveLength(1);
    expect(events.filter((e)=>e["message"]==="Done by Penny for QA User: QA action")).toHaveLength(1);
  }));
  it("Profile rating saves 4 independently of interview feedback", () => scenario("group_admin",false,async(tx,org,uid) => {
    const [before]=await tx`select rating from pg_temp.applications where id=${app}`;
    const id=await proposal(tx,org,uid,"rating",{rating:4,previousRating:before?.["rating"]??null});
    const [r]=await tx`select (pg_temp.confirm_assistant_action(${org},${id},false,false)).status status`;
    expect(r?.["status"]).toBe("done");
    const [saved]=await tx`select rating from pg_temp.applications where id=${app}`;
    expect(saved?.["rating"]).toBe(4);
  }));
  it("Interview saves once and changes the stage", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"interview",{startsAt:"2030-11-17T15:00:00Z",emailMode:"practice"});
    await tx`select pg_temp.confirm_assistant_action(${org},${id},false,false)`;
    await tx`select pg_temp.confirm_assistant_action(${org},${id},false,false)`;
    const [iv]=await tx`select count(*) n from pg_temp.interviews`;
    expect(Number(iv?.["n"])).toBe(1);
    const [a]=await tx`select status from pg_temp.applications where id=${app}`;
    expect(a?.["status"]).toBe("interview");
  }));
  it("Text confirmation does not itself send; one-time execution claim", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"text",{text:"QA Demo",mode:"practice"});
    const [r]=await tx`select (pg_temp.confirm_assistant_action(${org},${id},false,false)).status status`;
    expect(r?.["status"]).toBe("confirmed");
    const first=await tx`update pg_temp.assistant_actions set execution_started_at=now() where id=${id} and execution_started_at is null returning id`;
    const second=await tx`update pg_temp.assistant_actions set execution_started_at=now() where id=${id} and execution_started_at is null returning id`;
    expect(first).toHaveLength(1); expect(second).toHaveLength(0);
  }));
  it("A different user cannot confirm the proposal", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"note",{text:"QA private"});
    await tx`select set_config('request.jwt.claim.sub',${crypto.randomUUID()},true)`;
    await expect(tx`select pg_temp.confirm_assistant_action(${org},${id},false,false)`).rejects.toThrow("Action not found");
  }));
  it("Proposal details cannot be replaced after review", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"note",{text:"QA original"});
    await expect(tx`update pg_temp.assistant_actions set details='{"text":"changed"}' where id=${id}`).rejects.toThrow("Proposal details cannot change");
  }));
  it("Changed stage fails without overwriting the applicant", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"stage",{to:"offer",from:"screening"});
    await tx`update pg_temp.applications set status='interview' where id=${app}`;
    const [result]=await tx`select (pg_temp.confirm_assistant_action(${org},${id},false,false)).status status`;
    expect(result?.["status"]).toBe("failed");
    const [a]=await tx`select status from pg_temp.applications where id=${app}`;
    expect(a?.["status"]).toBe("interview");
  }));
  it("No decision requires extra confirmation", () => scenario("group_admin",false,async(tx,org,uid) => {
    const [before]=await tx`select status from pg_temp.applications where id=${app}`;
    const id=await proposal(tx,org,uid,"stage",{to:"rejected",from:before?.["status"]});
    await expect(tx`select pg_temp.confirm_assistant_action(${org},${id},false,false)`).rejects.toThrow("confirm the No decision");
  }));
  it("Demo proposal cannot silently become a Live text", () => scenario("group_admin",false,async(tx,org,uid) => {
    const id=await proposal(tx,org,uid,"text",{text:"QA",mode:"live"});
    await expect(tx`select pg_temp.confirm_assistant_action(${org},${id},false,false)`).rejects.toThrow("Texting mode changed");
  }));
  it("Plan requires approval, skips unchecked steps and keeps going after failure", () => scenario("group_admin",false,async(tx,org,uid) => {
    const first=await proposal(tx,org,uid,"stage",{to:"offer",from:"screening"});
    const skipped=await proposal(tx,org,uid,"note",{text:"Unchecked note"});
    const last=await proposal(tx,org,uid,"note",{text:"Selected plan note"});
    const [plan]=await tx`select pg_temp.create_assistant_plan(${org},'QA plan',${[first,skipped,last]}::uuid[]) id`;
    const id=String(plan?.["id"]);
    const [eventsBefore]=await tx`select count(*) n from pg_temp.application_events`;
    expect(Number(eventsBefore?.["n"])).toBe(0);
    await tx`select pg_temp.approve_assistant_plan(${org},${id},${[first,last]}::uuid[],false,false)`;
    const [omitted]=await tx`select status from pg_temp.assistant_actions where id=${skipped}`;
    expect(omitted?.["status"]).toBe("cancelled");
    await tx`update pg_temp.applications set status='interview' where id=${app}`;
    const [failed]=await tx`select (pg_temp.run_assistant_plan_step(${org},${id},${first},false)).status status`;
    expect(failed?.["status"]).toBe("failed");
    const [done]=await tx`select (pg_temp.run_assistant_plan_step(${org},${id},${last},false)).status status`;
    expect(done?.["status"]).toBe("done");
    await tx`select pg_temp.run_assistant_plan_step(${org},${id},${last},false)`;
    const [summary]=await tx`select (pg_temp.refresh_assistant_plan(${org},${id})).status status`;
    expect(summary?.["status"]).toBe("partly done");
    const events=await tx`select message from pg_temp.application_events`;
    expect(events.filter((e)=>e["message"]==="Selected plan note")).toHaveLength(1);
    expect(events.some((e)=>e["message"]==="Unchecked note")).toBe(false);
  }));
  it("Linked steps cannot bypass plan approval using single-action confirmation", () => scenario("group_admin",false,async(tx,org,uid) => {
    const ids=[await proposal(tx,org,uid,"note",{text:"one"}),await proposal(tx,org,uid,"note",{text:"two"})];
    await tx`select pg_temp.create_assistant_plan(${org},'QA',${ids}::uuid[])`;
    await expect(tx`select pg_temp.confirm_assistant_action(${org},${String(ids[0])},false,false)`).rejects.toThrow("Approve the plan first");
  }));
  it("Rejects plans above 25 steps at the database boundary", () => scenario("group_admin",false,async(tx,org,uid) => {
    await expect(tx`select pg_temp.create_assistant_plan(${org},'QA',${Array.from({length:26},()=>crypto.randomUUID())}::uuid[])`).rejects.toThrow("25 steps");
  }));
  it("Cancel plan prevents later step execution", () => scenario("group_admin",false,async(tx,org,uid) => {
    const ids=[await proposal(tx,org,uid,"note",{text:"one"}),await proposal(tx,org,uid,"note",{text:"two"})];
    const [plan]=await tx`select pg_temp.create_assistant_plan(${org},'QA',${ids}::uuid[]) id`;
    await tx`select pg_temp.approve_assistant_plan(${org},${plan?.["id"]},'{}'::uuid[],true,false)`;
    await expect(tx`select pg_temp.run_assistant_plan_step(${org},${plan?.["id"]},${String(ids[0])},false)`).rejects.toThrow("Approve your plan");
  }));
  it("Plan execution cannot run steps out of order", () => scenario("group_admin",false,async(tx,org,uid) => {
    const ids=[await proposal(tx,org,uid,"note",{text:"one"}),await proposal(tx,org,uid,"note",{text:"two"})];
    const [plan]=await tx`select pg_temp.create_assistant_plan(${org},'QA',${ids}::uuid[]) id`;
    await tx`select pg_temp.approve_assistant_plan(${org},${plan?.["id"]},${ids}::uuid[],false,false)`;
    await expect(tx`select pg_temp.run_assistant_plan_step(${org},${plan?.["id"]},${String(ids[1])},false)`).rejects.toThrow("earlier plan steps");
  }));
  it("A different user cannot approve someone else's plan", () => scenario("group_admin",false,async(tx,org,uid) => {
    const ids=[await proposal(tx,org,uid,"note",{text:"one"}),await proposal(tx,org,uid,"note",{text:"two"})];
    const [plan]=await tx`select pg_temp.create_assistant_plan(${org},'QA',${ids}::uuid[]) id`;
    await tx`select set_config('request.jwt.claim.sub',${crypto.randomUUID()},true)`;
    await expect(tx`select pg_temp.approve_assistant_plan(${org},${plan?.["id"]},${ids}::uuid[],false,false)`).rejects.toThrow("Plan not found");
  }));
});