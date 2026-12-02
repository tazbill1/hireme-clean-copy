import { useQuery,useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { myStaffSms,changeMyStaffSms,saveMyStaffPhone } from "@/lib/staff-sms.functions";
import { staffPhoneInput } from "@/lib/staff-sms-phone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
function StaffPhoneField({orgId,phone,busy,onSaved}:{orgId:string;phone:string|null;busy:boolean;onSaved:()=>Promise<void>}) {
 const save=useServerFn(saveMyStaffPhone),[draft,setDraft]=useState(phone??""),[saving,setSaving]=useState(false),[error,setError]=useState("");
 async function submit(event:React.FormEvent){event.preventDefault();const parsed=staffPhoneInput.safeParse({orgId,phone:draft});if(!parsed.success){setError("Enter a valid US phone number");return;}setError("");setSaving(true);try{await save({data:parsed.data});await onSaved();toast.success("Mobile number saved");}catch(e){setError(e instanceof Error?e.message:"Couldn't save your mobile number. Try again.");}finally{setSaving(false);}}
 return <form onSubmit={submit} className="min-w-0 space-y-2"><label htmlFor="staff-sms-phone" className="text-sm font-medium">Mobile number</label><div className="flex min-w-0 gap-2"><Input id="staff-sms-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={30} value={draft} disabled={busy||saving} onChange={e=>{setDraft(e.target.value);setError("");}} aria-invalid={!!error} aria-describedby={error?"staff-sms-phone-error":undefined} className="min-w-0 flex-1"/><Button type="submit" variant="outline" disabled={busy||saving||draft===(phone??"")}>{saving?"Saving…":"Save"}</Button></div>{error&&<p id="staff-sms-phone-error" role="alert" className="text-sm text-destructive">{error}</p>}</form>;
}
export function StaffSmsSetting({orgId}:{orgId:string}) {
 const load=useServerFn(myStaffSms),change=useServerFn(changeMyStaffSms),qc=useQueryClient();const [busy,setBusy]=useState(false),[code,setCode]=useState(""),[requested,setRequested]=useState(false),[demo,setDemo]=useState<string>();
 const {data,error}=useQuery({queryKey:["my-staff-sms",orgId],queryFn:()=>load({data:{orgId}})});
 async function run(operation:"send"|"verify"|"enable",enabled?:boolean){setBusy(true);try{const result=await change({data:{orgId,operation,code:operation==="verify"?code:undefined,enabled}});if(operation==="send"){setRequested(true);setDemo("demoCode" in result?result.demoCode:undefined);toast.success(data?.mode==="practice"?"Code simulated — no text sent":"Verification code sent");}if(operation==="verify"){setRequested(false);setCode("");setDemo(undefined);toast.success("askEnabled" in result&&result.askEnabled?"Phone verified. Ask Penny by text is on.":"Phone verified");}await qc.invalidateQueries({queryKey:["my-staff-sms",orgId]});}catch(e){toast.error(e instanceof Error?e.message:"Couldn't save.");}finally{setBusy(false);}}
 return <section className="min-w-0 space-y-4 border-b py-4">{error?<p role="alert">Couldn't load texting preferences.</p>:data?<>
 <StaffPhoneField key={`${orgId}:${data.phone}`} orgId={orgId} phone={data.phone} busy={busy} onSaved={async()=>{setRequested(false);setCode("");setDemo(undefined);await qc.invalidateQueries({queryKey:["my-staff-sms",orgId]});}}/>
 {data.askPending&&!data.verified&&<p className="rounded-xl bg-accent p-3 text-sm">Your HR team set you up to Ask Penny by text. Verify your phone below and it turns on.</p>}
 <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><Button variant="outline" disabled={busy||!data.phone} onClick={()=>run("send")}>Verify my phone for texting</Button><span className="text-sm text-muted-foreground">{data.verified?(data.sms_verification_mode==="practice"?"Verified for Demo only":"Phone verified"):"Phone not verified"}</span></div>
 {requested&&<div className="space-y-2">{demo&&<p className="text-sm">Demo code: {demo}. No text was sent. Verify again before Live use.</p>}<label htmlFor="staff-sms-code" className="text-sm">6-digit code</label><div className="flex min-w-0 flex-wrap gap-2"><Input id="staff-sms-code" className="w-36" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,""))}/><Button disabled={busy||code.length!==6} onClick={()=>run("verify")}>Verify</Button></div></div>}
 <div className="flex min-w-0 items-center justify-between gap-4"><label htmlFor="ask-by-text" className="text-sm font-medium">Ask Penny by text</label><Switch id="ask-by-text" checked={data.verified&&data.ask_by_text_enabled} disabled={busy||!data.verified} onCheckedChange={v=>run("enable",v)}/></div>
 </>:<p className="text-muted-foreground">Loading…</p>}</section>;
}
