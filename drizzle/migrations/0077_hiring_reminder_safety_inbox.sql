DO $$ DECLARE def text; BEGIN
 SELECT pg_get_functiondef('public.claim_hiring_reminder(uuid,uuid,timestamptz)'::regprocedure) INTO def;
 def:=replace(def,'n>=8','n>=25');
 def:=replace(def,'split_part(item.full_name,'' '',1)','left(item.full_name,60)');
 def:=replace(def,'  INSERT INTO public.hiring_reminder_items','  IF coalesce((SELECT sum(length(description)+5) FROM public.hiring_reminder_items WHERE reminder_id=r),0)+length(msg)>1350 THEN EXIT; END IF;\n  INSERT INTO public.hiring_reminder_items');
 def:=replace(def,'''||n||'' hiring items: ''','''||(SELECT count(*) FROM public.hiring_reminder_items WHERE reminder_id=r)||'' hiring items: ''');
 def:=replace(def,'\n',E'\n'); EXECUTE def;
 SELECT pg_get_functiondef('public.apply_hiring_reminder_reply(uuid,text,text,text,text)'::regprocedure) INTO def;
 def:=replace(def,'''^[1-8][HMPIR]$''','''^([1-9]|1[0-9]|2[0-5])[HMPIR]$''');
 def:=replace(def,'left(code,1)::integer','left(code,length(code)-1)::integer');
 def:=replace(def,'notifications(org_id,user_id,application_id,kind,title,body)','notifications(org_id,recipient_id,application_id,kind,title,body)');
 EXECUTE def;
END $$;
CREATE OR REPLACE FUNCTION public.hiring_reminder_deliverable(_id uuid,_now timestamptz DEFAULT now()) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.hiring_reminder_texts r JOIN public.org_members m ON m.org_id=r.org_id AND m.user_id=r.user_id JOIN public.messaging_settings s ON s.org_id=r.org_id WHERE r.id=_id AND s.mode=r.mode AND public.bulk_phone(m.phone)=r.to_phone AND coalesce((SELECT enabled FROM public.hiring_reminder_preferences p WHERE p.org_id=r.org_id AND p.user_id=r.user_id),m.role='hiring_manager') AND NOT EXISTS(SELECT 1 FROM public.hiring_reminder_items it LEFT JOIN public.applications a ON a.id=it.application_id AND a.org_id=it.org_id LEFT JOIN public.jobs j ON j.id=a.job_id AND j.org_id=a.org_id LEFT JOIN public.dealerships d ON d.id=a.dealership_id AND d.org_id=a.org_id WHERE it.reminder_id=r.id AND (a.id IS NULL OR a.archived_at IS NOT NULL OR a.merged_into_id IS NOT NULL OR j.hiring_manager_user_id IS DISTINCT FROM r.user_id OR NOT public.can_access_application(a.id,r.user_id) OR public.bulk_next_text_time(_now,coalesce(d.timezone,'America/Chicago'),s.send_start,s.send_end,s.send_days) IS DISTINCT FROM _now OR (_now AT TIME ZONE coalesce(d.timezone,'America/Chicago'))::date<>r.local_day)));
$$;
REVOKE ALL ON FUNCTION public.hiring_reminder_deliverable(uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hiring_reminder_deliverable(uuid,timestamptz) TO service_role;
CREATE OR REPLACE FUNCTION public.reply_inbox(_org uuid) RETURNS TABLE(application_id uuid,full_name text,store_name text,body text,channel text,latest_at timestamptz,unread_count bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH replies AS (
 SELECT m.id,m.application_id,m.body,m.channel,m.created_at FROM public.messages m WHERE m.org_id=_org AND m.unread_for=auth.uid() AND m.read_at IS NULL AND m.direction='in' AND m.party='candidate'
 UNION ALL SELECT it.id,it.application_id,coalesce(it.reply,it.description),'sms',coalesce(it.reply_at,r.sent_at) FROM public.hiring_reminder_items it JOIN public.hiring_reminder_texts r ON r.id=it.reminder_id AND r.org_id=it.org_id WHERE it.org_id=_org AND it.read_at IS NULL AND r.status IN ('sent','delivered','simulated') AND (r.user_id=auth.uid() OR EXISTS(SELECT 1 FROM public.applications a WHERE a.id=it.application_id AND a.org_id=_org AND a.assigned_recruiter=auth.uid()))
 ), visible AS (SELECT r.*,a.full_name,d.name store_name FROM replies r JOIN public.applications a ON a.id=r.application_id AND a.org_id=_org JOIN public.dealerships d ON d.id=a.dealership_id AND d.org_id=_org WHERE public.is_org_member(_org,auth.uid()) AND public.can_access_application(a.id,auth.uid()) AND a.archived_at IS NULL AND a.merged_into_id IS NULL)
 SELECT DISTINCT ON(v.application_id) v.application_id,v.full_name,v.store_name,v.body,v.channel,v.created_at,count(*) OVER(PARTITION BY v.application_id) FROM visible v ORDER BY v.application_id,v.created_at DESC,v.id;
$$;
CREATE TABLE public.hiring_reminder_reads(org_id uuid NOT NULL,item_id uuid NOT NULL REFERENCES public.hiring_reminder_items(id),user_id uuid NOT NULL,read_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(item_id,user_id));
GRANT SELECT ON public.hiring_reminder_reads TO authenticated;
GRANT ALL ON public.hiring_reminder_reads TO service_role;
ALTER TABLE public.hiring_reminder_reads ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_reminder_reads ON public.hiring_reminder_reads FOR SELECT TO authenticated USING(user_id=auth.uid() AND public.is_org_member(org_id,auth.uid()));
DO $$ DECLARE def text; BEGIN SELECT pg_get_functiondef('public.reply_inbox(uuid)'::regprocedure) INTO def; def:=replace(def,'it.read_at IS NULL','NOT EXISTS(SELECT 1 FROM public.hiring_reminder_reads rr WHERE rr.item_id=it.id AND rr.user_id=auth.uid() AND rr.read_at>=coalesce(it.reply_at,r.sent_at))'); EXECUTE def; END $$;
CREATE OR REPLACE FUNCTION public.read_hiring_reminders(_org uuid,_app uuid,_ids uuid[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE n integer; BEGIN
 IF NOT public.is_org_member(_org,auth.uid()) OR NOT public.can_access_application(_app,auth.uid()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 INSERT INTO public.hiring_reminder_reads(org_id,item_id,user_id) SELECT _org,it.id,auth.uid() FROM public.hiring_reminder_items it JOIN public.hiring_reminder_texts r ON r.id=it.reminder_id AND r.org_id=it.org_id JOIN public.applications a ON a.id=it.application_id AND a.org_id=it.org_id WHERE it.org_id=_org AND it.application_id=_app AND it.id=ANY(_ids) AND (r.user_id=auth.uid() OR a.assigned_recruiter=auth.uid()) ON CONFLICT(item_id,user_id) DO UPDATE SET read_at=now(); GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.read_hiring_reminders(uuid,uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_hiring_reminders(uuid,uuid,uuid[]) TO authenticated,service_role;