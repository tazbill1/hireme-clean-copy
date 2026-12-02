CREATE TABLE public.assistant_actions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES public.organizations(id),
 requested_by uuid NOT NULL,
 requester_name text NOT NULL,
 action_type text NOT NULL CHECK (action_type IN ('note','stage','text','interview','rating','feedback')),
 application_id uuid NOT NULL REFERENCES public.applications(id),
 job_id uuid REFERENCES public.jobs(id),
 details jsonb NOT NULL,
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','confirmed','cancelled','done','failed')),
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 confirmed_at timestamptz,
 cancelled_at timestamptz,
 done_at timestamptz,
 failed_at timestamptz
);
GRANT SELECT ON public.assistant_actions TO authenticated;
GRANT ALL ON public.assistant_actions TO service_role;
ALTER TABLE public.assistant_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own scoped assistant actions" ON public.assistant_actions FOR SELECT TO authenticated USING (requested_by=auth.uid() AND public.is_org_member(org_id,auth.uid()) AND public.can_access_application(application_id,auth.uid()));
CREATE INDEX assistant_actions_owner_created ON public.assistant_actions(org_id,requested_by,created_at DESC);

CREATE FUNCTION public.can_assistant_action(_org uuid,_app uuid,_type text,_details jsonb,_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT _uid IS NOT NULL AND public.is_org_member(_org,_uid) AND public.can_access_application(_app,_uid)
 AND EXISTS(SELECT 1 FROM public.applications a WHERE a.id=_app AND a.org_id=_org AND a.archived_at IS NULL AND a.merged_into_id IS NULL)
 AND _type IN ('note','stage','text','interview','rating','feedback')
 AND (_type<>'stage' OR (_details->>'to')<>'do_not_hire' OR public.can_post_jobs(_org,_uid))
 AND (_type<>'feedback' OR public.can_interview_feedback(_org,(_details->>'interviewId')::uuid,_uid));
$$;
REVOKE ALL ON FUNCTION public.can_assistant_action(uuid,uuid,text,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_assistant_action(uuid,uuid,text,jsonb,uuid) TO authenticated,service_role;

CREATE FUNCTION public.guard_assistant_action() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'proposed' THEN RAISE EXCEPTION 'Actions must start as proposals'; END IF;
  IF NOT public.can_assistant_action(NEW.org_id,NEW.application_id,NEW.action_type,NEW.details,NEW.requested_by) THEN RAISE EXCEPTION 'You are not allowed to perform this action'; END IF;
  IF NEW.job_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.jobs WHERE id=NEW.job_id AND org_id=NEW.org_id) THEN RAISE EXCEPTION 'Job belongs to another group'; END IF;
 ELSE
  IF ROW(NEW.org_id,NEW.requested_by,NEW.requester_name,NEW.action_type,NEW.application_id,NEW.job_id,NEW.details,NEW.created_at) IS DISTINCT FROM ROW(OLD.org_id,OLD.requested_by,OLD.requester_name,OLD.action_type,OLD.application_id,OLD.job_id,OLD.details,OLD.created_at) THEN RAISE EXCEPTION 'Proposal details cannot change'; END IF;
  IF NOT ((OLD.status='proposed' AND NEW.status IN ('confirmed','cancelled')) OR (OLD.status='confirmed' AND NEW.status IN ('done','failed'))) THEN RAISE EXCEPTION 'Action cannot run again'; END IF;
 END IF;
 NEW.updated_at:=now();
 RETURN NEW;
END $$;
CREATE TRIGGER guard_assistant_actions BEFORE INSERT OR UPDATE ON public.assistant_actions FOR EACH ROW EXECUTE FUNCTION public.guard_assistant_action();

CREATE FUNCTION public.confirm_assistant_action(_org uuid,_id uuid,_cancel boolean DEFAULT false,_confirm_rejection boolean DEFAULT false) RETURNS public.assistant_actions LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.assistant_actions; ap public.applications; iv uuid; st public.dealerships; t timestamptz; outcome jsonb; label text;
BEGIN
 SELECT * INTO a FROM public.assistant_actions WHERE id=_id AND org_id=_org AND requested_by=auth.uid() FOR UPDATE;
 IF a.id IS NULL OR NOT public.is_org_member(_org,auth.uid()) OR NOT public.can_access_application(a.application_id,auth.uid()) THEN RAISE EXCEPTION 'Action not found or no longer accessible'; END IF;
 IF a.status<>'proposed' THEN RETURN a; END IF;
 IF _cancel THEN UPDATE public.assistant_actions SET status='cancelled',cancelled_at=now() WHERE id=a.id RETURNING * INTO a; RETURN a; END IF;
 IF NOT public.can_assistant_action(_org,a.application_id,a.action_type,a.details,auth.uid()) THEN RAISE EXCEPTION 'You are not allowed to perform this action'; END IF;
 IF a.action_type='stage' AND a.details->>'to' IN ('rejected','unqualified','do_not_hire') AND NOT _confirm_rejection THEN RAISE EXCEPTION 'Please confirm the No decision first'; END IF;
 SELECT * INTO ap FROM public.applications WHERE id=a.application_id AND org_id=_org FOR UPDATE;
 IF a.action_type='text' AND (SELECT mode FROM public.messaging_settings WHERE org_id=_org) IS DISTINCT FROM a.details->>'mode' THEN RAISE EXCEPTION 'Texting mode changed. Ask for a new proposal before confirming'; END IF;
 UPDATE public.assistant_actions SET status='confirmed',confirmed_at=now() WHERE id=a.id RETURNING * INTO a;
 IF a.action_type='text' THEN RETURN a; END IF;
 BEGIN
  IF a.action_type='note' THEN
   IF NULLIF(btrim(a.details->>'text'),'') IS NULL OR length(a.details->>'text')>2000 THEN RAISE EXCEPTION 'Enter a note of up to 2000 characters'; END IF;
   PERFORM public.add_applicant_note(_org,a.application_id,a.details->>'text');
  ELSIF a.action_type='stage' THEN
   IF a.details->>'to' NOT IN ('new','screening','interview','interview_complete','offer','hired','rejected','unqualified','do_not_hire') THEN RAISE EXCEPTION 'Choose a current stage'; END IF;
   IF ap.status::text IS DISTINCT FROM a.details->>'from' THEN RAISE EXCEPTION 'Stage changed. Ask for a new proposal'; END IF;
   UPDATE public.applications SET status=(a.details->>'to')::public.application_status WHERE id=ap.id AND org_id=_org;
  ELSIF a.action_type='rating' THEN
   IF (a.details->>'rating')::integer NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Rating must be 1 to 5'; END IF;
   IF to_jsonb(ap.rating) IS DISTINCT FROM a.details->'previousRating' THEN RAISE EXCEPTION 'Rating changed. Ask for a new proposal'; END IF;
   UPDATE public.applications SET rating=(a.details->>'rating')::integer WHERE id=ap.id AND org_id=_org;
  ELSIF a.action_type='interview' THEN
   t:=(a.details->>'startsAt')::timestamptz;
   IF t IS NULL OR t<=now() THEN RAISE EXCEPTION 'Choose a future interview time'; END IF;
   SELECT * INTO st FROM public.dealerships WHERE id=ap.dealership_id AND org_id=_org;
   IF EXISTS(SELECT 1 FROM public.interviews i JOIN public.applications x ON x.id=i.application_id WHERE i.org_id=_org AND x.dealership_id=ap.dealership_id AND i.status='scheduled' AND i.starts_at<t+make_interval(mins=>coalesce(st.interview_minutes,30)) AND i.starts_at+make_interval(mins=>coalesce(i.duration_min,30))>t) THEN RAISE EXCEPTION 'That interview time is no longer available'; END IF;
   INSERT INTO public.interviews(org_id,application_id,starts_at,created_by,duration_min,location,source) VALUES(_org,ap.id,t,auth.uid(),coalesce(st.interview_minutes,30),coalesce(nullif(st.address,''),st.name),'manual') RETURNING id INTO iv;
   UPDATE public.applications SET status='interview' WHERE id=ap.id AND org_id=_org;
  ELSIF a.action_type='feedback' THEN
   PERFORM public.save_quick_interview_feedback(_org,(a.details->>'interviewId')::uuid,a.details->'feedback');
  END IF;
  label:=a.details->>'description';
  INSERT INTO public.application_events(org_id,application_id,kind,message,actor_id) VALUES(_org,ap.id,'assistant_action','Done by Penny for '||a.requester_name||': '||label,auth.uid());
  outcome:=jsonb_build_object('message',label,'interviewId',iv);
  UPDATE public.assistant_actions SET status='done',done_at=now(),result=outcome WHERE id=a.id RETURNING * INTO a;
 EXCEPTION WHEN OTHERS THEN
  UPDATE public.assistant_actions SET status='failed',failed_at=now(),result=jsonb_build_object('message',SQLERRM) WHERE id=a.id RETURNING * INTO a;
 END;
 RETURN a;
END $$;
REVOKE ALL ON FUNCTION public.confirm_assistant_action(uuid,uuid,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.confirm_assistant_action(uuid,uuid,boolean,boolean) TO authenticated;

CREATE FUNCTION public.finish_assistant_text(_id uuid,_success boolean,_result jsonb) RETURNS public.assistant_actions LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.assistant_actions;
BEGIN
 SELECT * INTO a FROM public.assistant_actions WHERE id=_id AND action_type='text' FOR UPDATE;
 IF a.id IS NULL THEN RAISE EXCEPTION 'Action unavailable'; END IF;
 IF a.status<>'confirmed' THEN RETURN a; END IF;
 IF _success THEN
  INSERT INTO public.application_events(org_id,application_id,kind,message,actor_id) VALUES(a.org_id,a.application_id,'assistant_action','Done by Penny for '||a.requester_name||': '||(_result->>'message'),a.requested_by);
 END IF;
 UPDATE public.assistant_actions SET status=CASE WHEN _success THEN 'done' ELSE 'failed' END,result=_result,done_at=CASE WHEN _success THEN now() END,failed_at=CASE WHEN NOT _success THEN now() END WHERE id=a.id RETURNING * INTO a;
 RETURN a;
END $$;
REVOKE ALL ON FUNCTION public.finish_assistant_text(uuid,boolean,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_assistant_text(uuid,boolean,jsonb) TO service_role;