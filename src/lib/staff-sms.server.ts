import { inStoreDateRange, storeDay } from "@/lib/store-dates";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { z } from "zod";
import { askActionSchema,describeAction } from "@/lib/ask-actions";
import { aiFitForAsk, askSystemPrompt } from "@/lib/gm-assistant";
import { aiScreeningFrom, fitScore, fitScoringFrom, visibleFit } from "@/lib/ai-fit";
import { isClosed } from "@/lib/jobs";
import { STATUSES } from "@/lib/jobs";
import { smsApplicantName,smsLink,smsPrivacy } from "@/lib/sms-privacy";
import { queueServiceSms } from "@/lib/staff-sms-outbox.server";
import { askGatewayTool,runAskGateway } from "@/lib/ask-gateway.server";
import { completeAssistantSideEffects } from "@/lib/assistant-actions.server";
import { nextSendTime } from "@/lib/messaging/core";
import { resolveStaffSmsSender } from "@/lib/staff-sms-routing.server";
type DB=SupabaseClient<Database>;
const appSchema=z.object({id:z.string().uuid(),full_name:z.string(),status:z.string(),rating:z.number().nullable(),created_at:z.string(),job_id:z.string(),dealership_id:z.string(),job:z.string(),store:z.string()});
const datasetSchema=z.object({applicants:z.array(appSchema),interviews:z.array(z.object({id:z.string(),application_id:z.string(),starts_at:z.string(),status:z.string()}))});
export async function handleStaffAskSms(db:DB,input:{orgId:string;storeId:string;from:string;body:string;providerId:string}) {
  const sender=await resolveStaffSmsSender(db,input.orgId,input.from);
  if(sender.kind==="not_staff")return false;
  if(sender.kind==="unresolved")return true;
  const uid=sender.userId;
  const {data:sid,error:claimError}=await db.rpc("claim_staff_sms",{_org:input.orgId,_uid:uid,_provider:input.providerId || crypto.randomUUID(),_body:input.body});if(claimError)throw new Error("Couldn't record the staff text.");if(!sid)return true;
  const {data:session}=await db.from("sms_staff_sessions").select("penny_reply").eq("org_id",input.orgId).eq("id",sid).single();
  const {data:settings}=await db.from("messaging_settings").select("mode,email_mode,send_start,send_end,send_days").eq("org_id",input.orgId).single();if(!settings)throw new Error("Texting isn't configured.");
  const {data:scope,error}=await db.rpc("staff_sms_data",{_org:input.orgId,_uid:uid});if(error)throw new Error("Couldn't check your store access.");const dataset=datasetSchema.parse(scope);const names=dataset.applicants.map(a=>a.full_name);
  const {data:stores}=await db.from("dealerships").select("id,timezone").eq("org_id",input.orgId);
  const zones=new Map((stores??[]).map(s=>[s.id,s.timezone]));
  let reply=session?.penny_reply??"";let pending:string|undefined;let link=smsLink();
  try {
    if(!reply && /^(YES|NO)$/i.test(input.body.trim())) {
      const {data:latest}=await db.from("assistant_actions").select("id,application_id,status,expires_at").eq("org_id",input.orgId).eq("requested_by",uid).eq("request_channel","sms").eq("status","proposed").order("created_at",{ascending:false}).limit(1).maybeSingle();
      if(!latest)reply="There is no pending action. Ask again to start a new request.";
      else {link=smsLink(latest.application_id);const {data:action,error}=await db.rpc("confirm_staff_sms_action",{_org:input.orgId,_uid:uid,_id:latest.id,_cancel:/^NO$/i.test(input.body.trim())});if(error||!action)throw new Error(error?.message??"Couldn't confirm this action.");
        if(action.status==="cancelled")reply=latest.expires_at && Date.parse(latest.expires_at)<=Date.now()?"That action expired after 15 minutes. Nothing changed. Ask again.":"Cancelled — nothing was changed.";
        else {await completeAssistantSideEffects(db,input.orgId,uid,action.id);const {data:after}=await db.from("assistant_actions").select("status,result").eq("org_id",input.orgId).eq("id",action.id).single();reply=after?.status==="done"?`Done. ${typeof after.result==="object"&&after.result&&!Array.isArray(after.result)?String(after.result["message"]??""):""}`:after?.status==="failed"?`This action could not be completed. Review it in the app: ${link}`:"The action is processing. Do not resend.";}
      }
    }
    if(!reply) {
      // A new request supersedes old proposals so a later YES cannot approve an unseen action.
      const {data:old}=await db.from("assistant_actions").select("id").eq("org_id",input.orgId).eq("requested_by",uid).eq("request_channel","sms").eq("status","proposed");
      for(const a of old??[])await db.rpc("confirm_staff_sms_action",{_org:input.orgId,_uid:uid,_id:a.id,_cancel:true});
      const safe=(a:z.infer<typeof appSchema>)=>({id:a.id,name:smsApplicantName(a.full_name),stage:a.status,applied:storeDay(a.created_at,zones.get(a.dealership_id)),store:a.store,time_zone:zones.get(a.dealership_id)||"America/Chicago",job:a.job,link:smsLink(a.id)});
      let proposed=false;const ambiguous=new Set<string>();
      // Saved fit results for applicants this person can already see; same score/label as the applicants list.
      const fitCache=new Map<string,unknown>();
      const loadFits=async(ids:string[])=>{const need=ids.filter(id=>!fitCache.has(id));for(let i=0;i<need.length;i+=200){const {data:rows}=await db.from("applications").select("id,ai_fit,dealership_id").eq("org_id",input.orgId).in("id",need.slice(i,i+200));for(const r of rows??[])fitCache.set(r.id,visibleFit(r.ai_fit,cutoffs.screening,r.dealership_id));}};
      const {data:ms}=await db.from("messaging_settings").select("automations").eq("org_id",input.orgId).maybeSingle();const cutoffs={...fitScoringFrom(ms?.automations),screening:aiScreeningFrom(ms?.automations)};
      const tools={
        search_applicants:askGatewayTool({description:"Find applicants by name, store, job or stage. More than one name match requires clarification. Full names in search input are allowed but returned names are first name and last initial only.",inputSchema:z.object({name:z.string().nullable(),store:z.string().nullable(),role:z.string().nullable(),stage:z.string().nullable(),applied_after:z.string().nullable(),applied_before:z.string().nullable()}),execute:async(f)=>{
          const rows=dataset.applicants.filter(a=>(!f.name||a.full_name.toLowerCase().includes(f.name.toLowerCase()))&&(!f.store||a.store.toLowerCase().includes(f.store.toLowerCase()))&&(!f.role||a.job.toLowerCase().includes(f.role.toLowerCase()))&&(!f.stage||a.status===f.stage)&&inStoreDateRange(a.created_at,f.applied_after,f.applied_before,zones.get(a.dealership_id)));
          if(f.name&&rows.length>1)for(const a of rows)ambiguous.add(a.id);return {count:rows.length,choose_applicant_first:!!f.name&&rows.length>1,applicants:rows.slice(0,40).map(safe)};
        }}),
        pipeline_report:askGatewayTool({description:"Count applicants by stage within the user's visible stores. Dates filter application creation. Returns exact counts, including new stage only when requested.",inputSchema:z.object({store:z.string().nullable(),stage:z.enum(STATUSES).nullable(),applied_after:z.string().nullable(),applied_before:z.string().nullable()}),execute:async(f)=>{const rows=dataset.applicants.filter(a=>(!f.store||a.store.toLowerCase().includes(f.store.toLowerCase()))&&(!f.stage||a.status===f.stage)&&inStoreDateRange(a.created_at,f.applied_after,f.applied_before,zones.get(a.dealership_id)));return {count:rows.length,by_stage:Object.fromEntries(STATUSES.map(s=>[s,rows.filter(a=>a.status===s).length])),truncated:dataset.applicants.length===5000};}}),
        find_top_candidates:askGatewayTool({description:"Best fit / strongest open applicants for a role, best first: ranked by the same final fit score shown on the applicants list. Use this for any best-fit question.",inputSchema:z.object({role:z.string(),store:z.string().nullable(),count:z.number().int().min(1).max(5)}),execute:async(f)=>{
          const rows=dataset.applicants.filter(a=>!isClosed(a.status)&&a.job.toLowerCase().includes(f.role.toLowerCase())&&(!f.store||a.store.toLowerCase().includes(f.store.toLowerCase())));
          await loadFits(rows.map(a=>a.id));
          const ranked=rows.map(a=>({a,f:fitScore(fitCache.get(a.id),cutoffs)})).sort((x,y)=>x.f===y.f?(y.a.rating??0)-(x.a.rating??0):x.f===null?1:y.f===null?-1:y.f-x.f).slice(0,f.count);
          return {looked_at:rows.length,order_is_final:true,candidates:ranked.map((x,i)=>({rank:i+1,...safe(x.a),ai_fit:aiFitForAsk(fitCache.get(x.a.id),cutoffs,x.a.dealership_id)}))};
        }}),
        list_interviews:askGatewayTool({description:"List interview dates and stages for visible applicants. No notes or personal information.",inputSchema:z.object({from:z.string(),to:z.string(),store:z.string().nullable()}),execute:async(f)=>({interviews:dataset.interviews.flatMap(i=>{const a=dataset.applicants.find(a=>a.id===i.application_id);return a&&inStoreDateRange(i.starts_at,f.from,f.to,zones.get(a.dealership_id))&&(!f.store||a.store.toLowerCase().includes(f.store.toLowerCase()))?[{when:i.starts_at,status:i.status,applicant:safe(a)}]:[];})})}),
        get_applicant:askGatewayTool({description:"SMS-safe details and interview dates for one visible applicant.",inputSchema:z.object({id:z.string().uuid()}),execute:async({id})=>{const a=dataset.applicants.find(a=>a.id===id);return a?{...safe(a),interviews:dataset.interviews.filter(i=>i.application_id===id)}:{error:"Not at your stores."};}}),
        propose_update:askGatewayTool({description:"Propose exactly one of the existing five actions, never execute. Multiple applicants/steps must be approved in the app. Exact text/note, explicit interview time or rating are required; never invent details.",inputSchema:z.object({applicant_id:z.string().uuid(),kind:z.enum(["stage","text","note","interview","rating"]),stage:z.enum(STATUSES).nullable(),text:z.string().max(2000).nullable(),rating:z.number().int().min(1).max(5).nullable(),starts_at:z.string().nullable(),time_zone:z.string().nullable()}),execute:async(f)=>{
          if(proposed)return {error:"Only one pending action is allowed by text. Use the app for plans."};if(ambiguous.has(f.applicant_id))return {error:"More than one name matches. Ask which applicant."};const a=dataset.applicants.find(a=>a.id===f.applicant_id);if(!a)return {error:"Your role does not allow this applicant."};
          const action=askActionSchema.parse({kind:f.kind,appId:a.id,name:smsApplicantName(a.full_name),to:f.stage,text:f.text,rating:f.rating,startsAt:f.starts_at,timeZone:f.time_zone});
          const {data:store}=await db.from("dealerships").select("timezone,interview_minutes").eq("org_id",input.orgId).eq("id",a.dealership_id).single();
          const at=nextSendTime(Date.now(),{start:settings.send_start,end:settings.send_end,days:settings.send_days,timeZone:store?.timezone||"America/Chicago"});
          const description=describeAction(action)+(action.kind==="text"?` · ${settings.mode==="live"?"Live — real text":"Demo — no real delivery"} · ${at&&at>Date.now()+1000?`Queued for ${new Date(at).toISOString()}`:"Follows applicant texting window"}`:action.kind==="interview"?` · ${store?.interview_minutes??30} minutes · Email ${settings.email_mode==="live"?"Live — real notices":"Practice — no real delivery"}`:"");
          // Never permit sensitive proposed content to be repeated over SMS.
          if(smsPrivacy(description,smsLink(a.id),names)!==description)return {error:`I can't share that by text. Use ${smsLink(a.id)}`};
          const {staffSmsName}=await import("@/lib/sms-identity.server");const who=await staffSmsName(db,input.orgId,uid);
          const details={...action,description,mode:settings.mode,emailMode:settings.email_mode} as Json;
          const {data:saved,error}=await db.rpc("propose_staff_sms_action",{_org:input.orgId,_uid:uid,_app:a.id,_details:details,_name:who});if(error||!saved)return {error:"Your role doesn't allow this action, or the details need correction."};pending=saved.id;link=smsLink(a.id);proposed=true;reply=`${description}. Reply YES to confirm or NO to cancel. Expires in 15 minutes.`;return {proposal:reply};
        }})
      };
      const {data:history}=await db.from("sms_staff_sessions").select("inbound_text,penny_reply").eq("org_id",input.orgId).eq("user_id",uid).neq("id",sid).gte("created_at",new Date(Date.now()-86400000).toISOString()).order("created_at",{ascending:false}).limit(10);
      const messages=(history??[]).reverse().flatMap(h=>[{role:"user" as const,content:h.inbound_text},...(h.penny_reply?[{role:"assistant" as const,content:h.penny_reply}]:[])]);messages.push({role:"user",content:input.body});
      const answer=await runAskGateway(askSystemPrompt({now:new Date().toISOString(),timeZone:"America/Chicago",name:null})+`\nSMS channel: hiring only. For other topics say exactly "I can only help with hiring." Count answers must state tool counts plainly (no report UI here). Names ONLY first name and last initial, stage and dates; no sensitive profiles, compensation, resumes or internal notes. Never repeat the user's supplied full names or PII. Use absolute workwithwerk.com applicant links. Best-fit replies: plain text, no markdown, one short line per person with score and label. One action only; multi-step requests must use ${smsLink()}. YES/NO confirmation is handled outside AI. Never claim an action has executed.`,messages,tools);
      if(!reply)reply=answer||"Please ask again, or open Ask in the app.";
    }
  }catch {reply=`I couldn't complete that request. Nothing else was changed. Please review it in the app: ${link}`;}
  reply=smsPrivacy(reply,link,names);
  await db.from("sms_staff_sessions").update({penny_reply:reply,pending_action:pending??null}).eq("org_id",input.orgId).eq("id",sid);
  await queueServiceSms(db,{orgId:input.orgId,storeId:input.storeId,userId:uid,phone:input.from,body:reply,purpose:"staff_ask",mode:settings.mode});return true;
}
export async function replyUnknownSms(db:DB,input:{orgId:string;storeId:string;from:string}){
  const {data:claim,error}=await db.rpc("claim_unknown_sms",{_org:input.orgId,_phone:input.from});if(error||!claim)return;
  const {data:s}=await db.from("messaging_settings").select("mode").eq("org_id",input.orgId).single();if(!s)return;
  await queueServiceSms(db,{...input,phone:input.from,body:"Hi! I can only help applicants and team members. Visit workwithwerk.com to apply.",purpose:"unknown_reply",mode:s.mode});
}
