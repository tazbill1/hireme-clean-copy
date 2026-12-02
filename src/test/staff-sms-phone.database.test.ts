import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
const db = process.env["SUPABASE_DB_URL"] ? postgres(process.env["SUPABASE_DB_URL"] ?? "", { max: 1 }) : undefined;
afterAll(async () => { if (db) await db.end(); });
describe.skipIf(!db)("Phone-change trigger on temporary fixtures only", () => {
  it("clears verification and turns Ask by text off when the number changes", async () => {
    if (!db) return;
    const [row] = await db`select pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace and proname='guard_staff_sms_profile'`;
    await db.unsafe(String(row?.["def"]).replace("public.guard_staff_sms_profile", "pg_temp.qa_profile_phone_guard"));
    await db.unsafe(`create temporary table qa_profile_phone (phone text, sms_phone_verified boolean, sms_verified_at timestamptz, ask_by_text_enabled boolean, sms_verified_phone text, sms_verification_mode text);
      insert into qa_profile_phone values ('+12025550198',true,now(),true,'+12025550198','live');
      create trigger qa_phone_guard before update on qa_profile_phone for each row execute function pg_temp.qa_profile_phone_guard();
      update qa_profile_phone set phone='+12025550199';`);
    const [saved] = await db`select * from qa_profile_phone`;
    expect(saved).toMatchObject({ phone: "+12025550199", sms_phone_verified: false, sms_verified_at: null, ask_by_text_enabled: false, sms_verified_phone: null, sms_verification_mode: null });
  });
});