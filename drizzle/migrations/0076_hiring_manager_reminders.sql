CREATE TABLE public.hiring_reminder_preferences(org_id uuid NOT NULL,user_id uuid NOT NULL,enabled boolean NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(org_id,user_id));
GRANT SELECT,INSERT,UPDATE ON public.hiring_reminder_preferences TO authenticated;
GRANT ALL ON public.hiring_reminder_preferences TO service_role;
ALTER TABLE public.hiring_reminder_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_preferences ON public.hiring_reminder_preferences TO authenticated USING(user_id=auth.uid() AND public.is_org_member(org_id,auth.uid())) WITH CHECK(user_id=auth.uid() AND public.is_org_member(org_id,auth.uid()));
CREATE TABLE public.hiring_reminder_texts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,user_id uuid NOT NULL,local_day date NOT NULL,to_phone text NOT NULL,from_phone text,body text NOT NULL,mode text NOT NULL,status text NOT NULL DEFAULT 'claimed',message_id uuid,created_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz,UNIQUE(org_id,user_id,local_day));
GRANT SELECT ON public.hiring_reminder_texts TO authenticated;
GRANT ALL ON public.hiring_reminder_texts TO service_role;
ALTER TABLE public.hiring_reminder_texts ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_reminders ON public.hiring_reminder_texts FOR SELECT TO authenticated USING(user_id=auth.uid() AND public.is_org_member(org_id,auth.uid()));
CREATE TABLE public.hiring_reminder_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,reminder_id uuid NOT NULL REFERENCES public.hiring_reminder_texts(id),application_id uuid NOT NULL,interview_id uuid,nudge_type text NOT NULL,position integer NOT NULL,description text NOT NULL,reply text,reply_at timestamptz,reply_provider_id text,read_at timestamptz,UNIQUE(reminder_id,position));
GRANT SELECT ON public.hiring_reminder_items TO authenticated;
GRANT ALL ON public.hiring_reminder_items TO service_role;
ALTER TABLE public.hiring_reminder_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_items ON public.hiring_reminder_items FOR SELECT TO authenticated USING(public.can_access_application(application_id,auth.uid()) AND public.is_org_member(org_id,auth.uid()));
ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS interviewer_user_id uuid;
ALTER TABLE public.assistant_nudges ADD COLUMN IF NOT EXISTS reminder_texted_at timestamptz;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS hiring_reminder_id uuid;
CREATE OR REPLACE FUNCTION public.claim_hiring_reminder(_org uuid,_uid uuid,_now timestamptz DEFAULT now()) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE m public.org_members; d public.dealerships; s public.messaging_settings; r uuid; item record; n integer:=0; msg text:=''; day date; dest text;
BEGIN
 SELECT * INTO m FROM public.org_members WHERE org_id=_org AND user_id=_uid;
 IF m.id IS NULL OR NOT coalesce((SELECT enabled FROM public.hiring_reminder_preferences WHERE org_id=_org AND user_id=_uid),m.role='hiring_manager') THEN RETURN NULL; END IF;
 dest:=public.bulk_phone(m.phone); IF dest IS NULL THEN RETURN NULL; END IF;
 SELECT st.* INTO d FROM public.jobs j JOIN public.dealerships st ON st.id=j.dealership_id AND st.org_id=j.org_id WHERE j.org_id=_org AND j.hiring_manager_user_id=_uid AND public.can_access_store(_org,st.id,_uid) ORDER BY st.id LIMIT 1;
 IF d.id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.messaging_settings WHERE org_id=_org;
 IF s.org_id IS NULL OR public.bulk_next_text_time(_now,coalesce(d.timezone,'America/Chicago'),s.send_start,s.send_end,s.send_days) IS DISTINCT FROM _now THEN RETURN NULL; END IF;
 day:=(_now AT TIME ZONE coalesce(d.timezone,'America/Chicago'))::date;
 PERFORM pg_advisory_xact_lock(hashtextextended(_org::text||_uid::text||day::text,41));
 IF EXISTS(SELECT 1 FROM public.hiring_reminder_texts WHERE org_id=_org AND user_id=_uid AND local_day=day) THEN RETURN NULL; END IF;
 PERFORM public.build_assistant_nudges(_org,_uid);
 FOR item IN SELECT DISTINCT a.id,a.full_name,x.nudge_type,i.id interview_id FROM public.assistant_nudges x CROSS JOIN LATERAL unnest(x.application_ids) aid JOIN public.applications a ON a.id=aid AND a.org_id=x.org_id JOIN public.jobs j ON j.id=a.job_id AND j.org_id=a.org_id JOIN public.dealerships st ON st.id=a.dealership_id AND st.org_id=a.org_id LEFT JOIN public.interviews i ON i.application_id=a.id AND i.org_id=a.org_id AND i.id=ANY(x.interview_ids) WHERE x.org_id=_org AND x.user_id=_uid AND x.active AND x.status='new' AND x.nudge_type IN ('no_feedback','no_interviewer','offer_pending','new_uncontacted') AND j.hiring_manager_user_id=_uid AND public.can_access_application(a.id,_uid) AND public.bulk_next_text_time(_now,coalesce(st.timezone,'America/Chicago'),s.send_start,s.send_end,s.send_days)=_now AND (x.nudge_type<>'no_interviewer' OR i.interviewer_user_id IS NULL) ORDER BY x.nudge_type,a.id,i.id LOOP
  IF n>=8 THEN EXIT; END IF;
  IF r IS NULL THEN INSERT INTO public.hiring_reminder_texts(org_id,user_id,local_day,to_phone,from_phone,body,mode) VALUES(_org,_uid,day,dest,public.bulk_phone(d.sms_number),'',s.mode) RETURNING id INTO r; END IF;
  n:=n+1;
  msg:=CASE item.nudge_type WHEN 'no_feedback' THEN 'Feedback for '||split_part(item.full_name,' ',1)||' is over 2 days overdue; reply '||n||'H Hire, '||n||'M Maybe, '||n||'P Pass, '||n||'R HR.' WHEN 'no_interviewer' THEN 'Interview for '||split_part(item.full_name,' ',1)||' within 24h needs an interviewer; reply '||n||'I to assign yourself, '||n||'R HR.' WHEN 'offer_pending' THEN 'Offer for '||split_part(item.full_name,' ',1)||' pending over 5 days; reply '||n||'R HR.' ELSE 'New applicant '||split_part(item.full_name,' ',1)||' not contacted within 24h; reply '||n||'R HR.' END;
  INSERT INTO public.hiring_reminder_items(org_id,reminder_id,application_id,interview_id,nudge_type,position,description) VALUES(_org,r,item.id,item.interview_id,item.nudge_type,n,msg);
 END LOOP;
 IF r IS NOT NULL THEN UPDATE public.hiring_reminder_texts SET body='hireme by WerkandMe: Hi '||split_part(m.email,'@',1)||', '||n||' hiring items: '||(SELECT string_agg(position||') '||description,' ' ORDER BY position) FROM public.hiring_reminder_items WHERE reminder_id=r.id)||' Reply STOP REMINDERS to turn these off.' WHERE id=r; END IF;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.claim_hiring_reminder(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_hiring_reminder(uuid,uuid,timestamptz) TO service_role;
CREATE OR REPLACE FUNCTION public.hiring_reminder_delivery() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE r public.hiring_reminder_texts; it record; BEGIN
 IF NEW.hiring_reminder_id IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
 SELECT * INTO r FROM public.hiring_reminder_texts WHERE id=NEW.hiring_reminder_id AND org_id=NEW.org_id;
 UPDATE public.hiring_reminder_texts SET status=NEW.status,sent_at=NEW.sent_at WHERE id=r.id;
 IF NEW.status IN ('sent','simulated') AND OLD.status NOT IN ('sent','simulated','delivered') THEN
 FOR it IN SELECT * FROM public.hiring_reminder_items WHERE reminder_id=r.id LOOP
 INSERT INTO public.application_events(org_id,application_id,kind,message,actor_id) VALUES(r.org_id,it.application_id,'hiring_reminder','Reminder texted'||CASE WHEN NEW.status='simulated' THEN ' (demo)' ELSE '' END||': '||it.description,r.user_id);
 UPDATE public.assistant_nudges SET reminder_texted_at=NEW.sent_at WHERE org_id=r.org_id AND user_id=r.user_id AND active AND nudge_type=it.nudge_type AND it.application_id=ANY(application_ids);
 END LOOP; END IF; RETURN NEW; END $$;
CREATE TRIGGER hiring_reminder_delivery AFTER UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.hiring_reminder_delivery();
CREATE OR REPLACE FUNCTION public.apply_hiring_reminder_reply(_org uuid,_from text,_to text,_body text,_provider text DEFAULT '') RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.hiring_reminder_texts; it public.hiring_reminder_items; uid uuid; code text:=upper(btrim(_body)); outcome text; oldclaims text; card uuid;
BEGIN
 SELECT * INTO r FROM public.hiring_reminder_texts WHERE org_id=_org AND to_phone=public.bulk_phone(_from) AND from_phone=public.bulk_phone(_to) AND status IN ('sent','delivered','simulated') ORDER BY created_at DESC LIMIT 1;
 IF r.id IS NULL THEN RETURN NULL; END IF;
 SELECT m.user_id INTO uid FROM public.org_members m WHERE m.org_id=_org AND m.user_id=r.user_id AND public.bulk_phone(m.phone)=r.to_phone;
 IF uid IS NULL OR r.created_at<now()-interval '7 days' THEN RETURN 'Reminder is no longer available'; END IF;
 IF code='STOP REMINDERS' THEN
 INSERT INTO public.hiring_reminder_preferences(org_id,user_id,enabled) VALUES(_org,uid,false) ON CONFLICT(org_id,user_id) DO UPDATE SET enabled=false,updated_at=now();
 FOR it IN SELECT * FROM public.hiring_reminder_items WHERE reminder_id=r.id LOOP INSERT INTO public.application_events(org_id,application_id,kind,message,actor_id) VALUES(_org,it.application_id,'hiring_reminder','Hiring manager replied STOP REMINDERS',uid); UPDATE public.hiring_reminder_items SET reply=code,reply_at=now(),read_at=NULL WHERE id=it.id; END LOOP;
 RETURN 'Hiring reminder texts turned off'; END IF;
 IF code !~ '^[1-8][HMPIR]$' THEN IF code~'^[0-9]+[A-Z]$' THEN RETURN 'Use a reply code from your latest hiring reminder'; END IF; RETURN NULL; END IF;
 SELECT * INTO it FROM public.hiring_reminder_items WHERE reminder_id=r.id AND position=left(code,1)::integer FOR UPDATE;
 IF it.id IS NULL OR NOT public.can_access_application(it.application_id,uid) OR NOT EXISTS(SELECT 1 FROM public.applications a JOIN public.jobs j ON j.id=a.job_id AND j.org_id=a.org_id WHERE a.id=it.application_id AND a.org_id=_org AND a.archived_at IS NULL AND j.hiring_manager_user_id=uid) THEN RETURN 'This hiring item is no longer available'; END IF;
 IF it.reply_at IS NOT NULL THEN RETURN 'This hiring item already has a reply'; END IF;
 oldclaims:=current_setting('request.jwt.claims',true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',uid,'role','authenticated','email',(SELECT email FROM public.org_members WHERE org_id=_org AND user_id=uid))::text,true);
 IF right(code,1) IN ('H','M','P') AND it.nudge_type='no_feedback' AND public.can_interview_feedback(_org,it.interview_id,uid) AND EXISTS(SELECT 1 FROM public.interviews WHERE id=it.interview_id AND org_id=_org AND status IN ('scheduled','completed') AND starts_at+make_interval(mins=>duration_min)<now()-interval '2 days') THEN
  SELECT id INTO card FROM public.interview_scorecards WHERE org_id=_org AND interview_id=it.interview_id AND author_id=uid;
  IF card IS NULL THEN INSERT INTO public.interview_scorecards(org_id,interview_id,application_id,author_id,feedback_recommendation,feedback_updated_at) VALUES(_org,it.interview_id,it.application_id,uid,CASE right(code,1) WHEN 'H' THEN 'hire' WHEN 'M' THEN 'maybe' ELSE 'pass' END,now());
  ELSE UPDATE public.interview_scorecards SET feedback_recommendation=CASE right(code,1) WHEN 'H' THEN 'hire' WHEN 'M' THEN 'maybe' ELSE 'pass' END,feedback_updated_at=now() WHERE id=card; END IF;
  outcome:='Quick feedback saved: '||CASE right(code,1) WHEN 'H' THEN 'Hire' WHEN 'M' THEN 'Maybe' ELSE 'Pass' END;
 ELSIF right(code,1)='I' AND it.nudge_type='no_interviewer' THEN
  UPDATE public.interviews SET interviewer_user_id=uid WHERE id=it.interview_id AND org_id=_org AND interviewer_user_id IS NULL AND status='scheduled' AND starts_at>now();
  IF NOT FOUND THEN outcome:='Interviewer already assigned or interview changed'; ELSE outcome:='Hiring manager assigned as interviewer'; END IF;
 ELSIF right(code,1)='R' THEN
  INSERT INTO public.notifications(org_id,user_id,application_id,kind,title,body) SELECT _org,m.user_id,it.application_id,'hiring_reminder','Hiring item needs HR follow-up',it.description FROM public.org_members m WHERE m.org_id=_org AND m.role IN ('recruiter','group_admin') AND public.can_access_application(it.application_id,m.user_id);
  outcome:='Flagged for HR follow-up';
 ELSE outcome:='That reply code is not allowed for this item'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(oldclaims,''),true);
 UPDATE public.hiring_reminder_items SET reply=code||': '||outcome,reply_at=now(),reply_provider_id=_provider,read_at=NULL WHERE id=it.id;
 INSERT INTO public.application_events(org_id,application_id,kind,message,actor_id) VALUES(_org,it.application_id,'hiring_reminder','Hiring manager replied '||code||': '||outcome,uid);
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.apply_hiring_reminder_reply(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_hiring_reminder_reply(uuid,text,text,text,text) TO service_role;