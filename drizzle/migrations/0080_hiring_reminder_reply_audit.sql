CREATE TABLE public.hiring_reminder_replies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,reminder_id uuid NOT NULL REFERENCES public.hiring_reminder_texts(id),body text NOT NULL,provider_id text,outcome text,created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.hiring_reminder_replies TO authenticated;
GRANT ALL ON public.hiring_reminder_replies TO service_role;
ALTER TABLE public.hiring_reminder_replies ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_reply_audit ON public.hiring_reminder_replies FOR SELECT TO authenticated USING(public.is_org_member(org_id,auth.uid()) AND EXISTS(SELECT 1 FROM public.hiring_reminder_texts r WHERE r.id=reminder_id AND r.org_id=hiring_reminder_replies.org_id AND r.user_id=auth.uid()));
CREATE UNIQUE INDEX reminder_provider_reply ON public.hiring_reminder_replies(org_id,provider_id) WHERE provider_id IS NOT NULL;
DO $$ DECLARE def text; BEGIN SELECT pg_get_functiondef('public.apply_hiring_reminder_reply(uuid,text,text,text,text)'::regprocedure) INTO def; def:=replace(def,'public.apply_hiring_reminder_reply','public.execute_hiring_reminder_reply'); EXECUTE def; END $$;
REVOKE ALL ON FUNCTION public.execute_hiring_reminder_reply(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.execute_hiring_reminder_reply(uuid,text,text,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.apply_hiring_reminder_reply(_org uuid,_from text,_to text,_body text,_provider text DEFAULT '') RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE r public.hiring_reminder_texts; outcome text; reply_id uuid; it record; BEGIN
 IF upper(btrim(_body))<>'STOP REMINDERS' AND upper(btrim(_body))!~'^[0-9]+[HMPIR]$' THEN RETURN NULL; END IF;
 SELECT * INTO r FROM public.hiring_reminder_texts WHERE org_id=_org AND to_phone=public.bulk_phone(_from) AND from_phone=public.bulk_phone(_to) AND status IN ('sent','delivered','simulated') ORDER BY created_at DESC LIMIT 1;
 IF r.id IS NULL THEN RETURN 'No current hiring reminder'; END IF;
 INSERT INTO public.hiring_reminder_replies(org_id,reminder_id,body,provider_id) VALUES(_org,r.id,left(_body,1600),nullif(_provider,'')) ON CONFLICT DO NOTHING RETURNING id INTO reply_id;
 IF reply_id IS NULL THEN RETURN 'Reply already recorded'; END IF;
 outcome:=public.execute_hiring_reminder_reply(_org,_from,_to,_body,_provider);
 UPDATE public.hiring_reminder_replies SET outcome=outcome WHERE id=reply_id;
 IF coalesce(outcome,'') NOT IN ('Quick feedback saved: Hire','Quick feedback saved: Maybe','Quick feedback saved: Pass','Hiring manager assigned as interviewer','Flagged for HR follow-up','Hiring reminder texts turned off') THEN
 FOR it IN SELECT * FROM public.hiring_reminder_items WHERE reminder_id=r.id AND (position=coalesce(nullif(regexp_replace(_body,'[^0-9]','','g'),'')::integer,-1) OR upper(btrim(_body))='STOP REMINDERS') LOOP
 INSERT INTO public.application_events(org_id,application_id,kind,message,actor_id) VALUES(_org,it.application_id,'hiring_reminder','Hiring reminder reply: '||left(_body,100)||' — '||coalesce(outcome,'Not applied'),r.user_id);
 END LOOP; END IF;
 RETURN coalesce(outcome,'Reply recorded'); END $$;
REVOKE ALL ON FUNCTION public.apply_hiring_reminder_reply(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_hiring_reminder_reply(uuid,text,text,text,text) TO service_role;