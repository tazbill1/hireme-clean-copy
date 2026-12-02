import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { smsPrivacy } from "@/lib/sms-privacy";
import { isInSendWindow, toE164 } from "@/lib/messaging/core";
import { sendTwilio } from "@/lib/messaging/twilio.server";
type DB = SupabaseClient<Database>;
export async function queueServiceSms(db: DB, input: { orgId: string; storeId: string; userId?: string; phone: string; body: string; purpose: "staff_ask" | "staff_verification" | "unknown_reply"; mode: string }) {
  const body = input.purpose === "staff_verification" && /^hireme by WerkandMe: Your verification code is \d{6}\. Expires in 10 minutes\.$/.test(input.body) ? input.body : smsPrivacy(input.body);
  const { data, error } = await db.from("sms_service_outbox").insert({ org_id: input.orgId,store_id: input.storeId,user_id: input.userId ?? null, to_phone: input.phone, body,purpose: input.purpose,mode: input.mode }).select("id").single();
  if (error || !data) throw new Error("Couldn't queue the reply.");
  await deliverServiceSms(db,[data.id]); return data.id;
}
export async function deliverServiceSms(db: DB, ids?: string[]) {
  let q=db.from("sms_service_outbox").select("*").eq("status","queued").order("created_at").limit(100); if(ids) q=q.in("id",ids);
  const {data:rows}=await q;
  for(const row of rows??[]) {
    const {data:claim}=await db.from("sms_service_outbox").update({status:"sending"}).eq("id",row.id).eq("status","queued").select("id").maybeSingle(); if(!claim) continue;
    const [{data:s},{data:store},{data:opt},{data:member}]=await Promise.all([
      db.from("messaging_settings").select("mode,send_start,send_end,send_days").eq("org_id",row.org_id).single(),
      db.from("dealerships").select("sms_number,timezone").eq("org_id",row.org_id).eq("id",row.store_id).single(),
      db.from("sms_opt_outs").select("id").eq("org_id",row.org_id).eq("phone",row.to_phone).maybeSingle(),
      row.user_id?db.from("org_members").select("phone,sms_phone_verified,ask_by_text_enabled,sms_verified_phone,sms_verification_mode").eq("org_id",row.org_id).eq("user_id",row.user_id).maybeSingle():Promise.resolve({data:null})]);
    let allowed=!!s && !!store && s.mode===row.mode && !opt;
    if(row.user_id) allowed=allowed && !!member && toE164(member.phone)===row.to_phone;
    if(row.purpose==="staff_ask") allowed=allowed && !!member?.sms_phone_verified && !!member.ask_by_text_enabled && member.sms_verified_phone===row.to_phone && (s?.mode==="practice" || member.sms_verification_mode==="live");
    if(row.is_staff_intro && row.user_id) {
      const {data:access,error}=await db.rpc("can_access_store",{_org:row.org_id,_store:row.store_id,_uid:row.user_id});
      allowed=allowed && !error && access===true;
    }
    if(!allowed) {await db.from("sms_service_outbox").update({status:"blocked",error:"Phone, consent or texting mode changed"}).eq("id",row.id);continue;}
    // Only the introduction observes the window; existing staff answers and
    // verification-code delivery retain their current immediate behavior.
    if(row.is_staff_intro && s && store && !isInSendWindow(Date.now(),{start:s.send_start,end:s.send_end,days:s.send_days,timeZone:store.timezone??"America/Chicago"})) {
      await db.from("sms_service_outbox").update({status:"queued"}).eq("id",row.id);continue;
    }
    const body=row.purpose==="staff_verification" && /^hireme by WerkandMe: Your verification code is \d{6}\. Expires in 10 minutes\.$/.test(row.body)?row.body:smsPrivacy(row.body);
    if(s?.mode!=="live") { await db.from("sms_service_outbox").update({status:"simulated",body,...(row.is_staff_intro?{delivery_label:"Sent (demo)",sent_at:new Date().toISOString()}:{})}).eq("id",row.id);continue; }
    try {const from=toE164(store?.sms_number);if(!from) throw new Error("No texting number for this store"); const sent=await sendTwilio({to:row.to_phone,from,body});await db.from("sms_service_outbox").update({status:"sent",provider_id:sent.providerMessageId,body,...(row.is_staff_intro?{delivery_label:"Sent",sent_at:new Date().toISOString()}:{})}).eq("id",row.id);}catch(e){await db.from("sms_service_outbox").update({status:"failed",error:e instanceof Error?e.message:"Text failed"}).eq("id",row.id);}
  }
}

/** Drain only this user's intro, never unrelated queued staff replies. */
export async function deliverStaffIntro(db: DB, orgId: string, userId: string) {
  const {data:rows}=await db.from("sms_service_outbox").select("id").eq("org_id",orgId).eq("user_id",userId).eq("is_staff_intro",true).eq("status","queued");
  if(rows?.length) await deliverServiceSms(db,rows.map(row=>row.id));
}
