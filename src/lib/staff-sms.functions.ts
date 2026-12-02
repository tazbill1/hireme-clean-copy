import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { staffPhoneInput } from "@/lib/staff-sms-phone";
const orgInput=z.object({orgId:z.string().uuid()});
export const myStaffSms=createServerFn({method:"POST"}).middleware([requireSupabaseAuth]).inputValidator((i:z.input<typeof orgInput>)=>orgInput.parse(i)).handler(async({data,context})=>{
  const {data:member,error}=await context.supabase.from("org_members").select("phone,sms_phone_verified,sms_verification_mode,ask_by_text_enabled").eq("org_id",data.orgId).eq("user_id",context.userId).single();
  if(error||!member) throw new Error("Your staff profile wasn't found.");
  const {data:s}=await context.supabase.from("messaging_settings").select("mode").eq("org_id",data.orgId).single();
  const verified=member.sms_phone_verified && (s?.mode==="practice" || member.sms_verification_mode==="live");
  // HR asked on the invite for Ask Penny by text; it turns on once they verify.
  const {supabaseAdmin:db}=await import("@/integrations/supabase/client.server");
  const {data:pending}=await db.from("org_invites").select("id").eq("org_id",data.orgId).eq("accepted_by",context.userId).eq("ask_by_text",true).limit(1);
  return {...member,verified,mode:s?.mode??"practice",askPending:!!pending?.length&&!member.ask_by_text_enabled};
});
export const saveMyStaffPhone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: z.input<typeof staffPhoneInput>) => staffPhoneInput.parse(input))
  .handler(async ({ data, context }) => {
    const { data: member, error } = await context.supabase.from("org_members")
      .select("id,phone").eq("org_id", data.orgId).eq("user_id", context.userId).single();
    if (error || !member) throw new Error("Your staff profile wasn't found.");
    const { toE164 } = await import("@/lib/messaging/core");
    if (toE164(member.phone) === data.phone) return { phone: member.phone };
    // Self-service only: membership is checked with the caller's RLS client before
    // the privileged write, and neither a user ID nor any other field is accepted.
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: saved, error: saveError } = await db.from("org_members")
      .update({ phone: data.phone }).eq("id", member.id)
      .eq("org_id", data.orgId).eq("user_id", context.userId)
      .select("phone").single();
    // The existing phone-change trigger clears verification and Ask-by-text.
    if (saveError || !saved || saved.phone !== data.phone) throw new Error("Couldn't save your mobile number. Try again.");
    return { phone: saved.phone };
  });
const changeInput=orgInput.extend({operation:z.enum(["send","verify","enable"]),code:z.string().regex(/^\d{6}$/).optional(),enabled:z.boolean().optional()});
export const changeMyStaffSms=createServerFn({method:"POST"}).middleware([requireSupabaseAuth]).inputValidator((i:z.input<typeof changeInput>)=>changeInput.parse(i)).handler(async({data,context})=>{
  const {data:member}=await context.supabase.from("org_members").select("phone,sms_phone_verified,sms_verification_mode").eq("org_id",data.orgId).eq("user_id",context.userId).single();
  if(!member) throw new Error("Your staff profile wasn't found.");
  const {supabaseAdmin:db}=await import("@/integrations/supabase/client.server"); const {toE164}=await import("@/lib/messaging/core");const phone=toE164(member.phone);if(!phone)throw new Error("Add a mobile number to your team profile first.");
  const {data:s}=await db.from("messaging_settings").select("mode").eq("org_id",data.orgId).single();if(!s)throw new Error("Texting isn't set up.");
  const intro=async()=>{const {deliverStaffIntro}=await import("@/lib/staff-sms-outbox.server");await deliverStaffIntro(db,data.orgId,context.userId);};
  if(data.operation==="enable") {const {error}=await db.rpc("set_staff_sms_enabled",{_org:data.orgId,_uid:context.userId,_enabled:!!data.enabled});if(error)throw new Error("Verify your phone first, then try again.");if(data.enabled)await intro();return {};}
  const {createHash,randomInt}=await import("node:crypto");const hash=(code:string)=>createHash("sha256").update(`${data.orgId}|${context.userId}|${phone}|${code}`).digest("hex");
  if(data.operation==="verify") {if(!data.code)throw new Error("Enter the six-digit code.");const {data:ok,error}=await db.rpc("finish_staff_sms_verification",{_org:data.orgId,_uid:context.userId,_hash:hash(data.code)});if(error||!ok)throw new Error("Code is incorrect or expired. Request a new code.");
    const {data:pending}=await db.from("org_invites").select("id").eq("org_id",data.orgId).eq("accepted_by",context.userId).eq("ask_by_text",true);
    if(pending?.length){const {error:onError}=await db.rpc("set_staff_sms_enabled",{_org:data.orgId,_uid:context.userId,_enabled:true});if(!onError){await db.from("org_invites").update({ask_by_text:false}).in("id",pending.map(p=>p.id));await intro();return {askEnabled:true};}}
    await intro();return {};}
  const {data:stores}=await context.supabase.from("dealerships").select("id,sms_number").eq("org_id",data.orgId).not("sms_number","is",null).limit(20);const store=stores?.find(x=>toE164(x.sms_number));if(!store)throw new Error("No texting number at your stores.");
  const code=String(randomInt(100000,1000000)); const {error}=await db.rpc("start_staff_sms_verification",{_org:data.orgId,_uid:context.userId,_phone:phone,_hash:hash(code),_mode:s.mode});if(error)throw new Error(error.message);
  const {queueServiceSms}=await import("@/lib/staff-sms-outbox.server");await queueServiceSms(db,{orgId:data.orgId,storeId:store.id,userId:context.userId,phone,body:`hireme by WerkandMe: Your verification code is ${code}. Expires in 10 minutes.`,purpose:"staff_verification",mode:s.mode});
  return {demoCode:s.mode==="practice"?code:undefined};
});
