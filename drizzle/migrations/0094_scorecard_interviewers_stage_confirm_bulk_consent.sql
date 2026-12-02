CREATE OR REPLACE FUNCTION public.scorecard_interviewer_options(_app uuid)
RETURNS TABLE(user_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT m.user_id, m.email
  FROM public.applications a
  JOIN public.org_members m ON m.org_id = a.org_id
  WHERE a.id = _app
    AND auth.uid() IS NOT NULL
    AND public.is_org_member(a.org_id, auth.uid())
    AND public.can_access_application(_app, auth.uid())
    AND public.can_access_application(_app, m.user_id)
  ORDER BY m.email
$$;
REVOKE ALL ON FUNCTION public.scorecard_interviewer_options(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scorecard_interviewer_options(uuid) TO authenticated;

DROP POLICY IF EXISTS "add own scorecard" ON public.interview_scorecards;
DROP POLICY IF EXISTS "change own scorecard" ON public.interview_scorecards;
CREATE POLICY "add own scorecard" ON public.interview_scorecards FOR INSERT TO authenticated
WITH CHECK (
  public.can_access_application(application_id, auth.uid())
  AND org_id = (SELECT x.org_id FROM public.applications x WHERE x.id = application_id)
  AND EXISTS (SELECT 1 FROM public.interviews i WHERE i.id = interview_id AND i.application_id = interview_scorecards.application_id AND i.org_id = interview_scorecards.org_id)
  AND (author_id = auth.uid() OR (public.is_org_member(org_id, author_id) AND public.can_access_application(application_id, author_id)))
);
CREATE POLICY "change own scorecard" ON public.interview_scorecards FOR UPDATE TO authenticated
USING (
  public.can_access_application(application_id, auth.uid())
  AND (author_id = auth.uid() OR (public.is_org_member(org_id, author_id) AND public.can_access_application(application_id, author_id)))
)
WITH CHECK (
  public.can_access_application(application_id, auth.uid())
  AND org_id = (SELECT x.org_id FROM public.applications x WHERE x.id = application_id)
  AND (author_id = auth.uid() OR (public.is_org_member(org_id, author_id) AND public.can_access_application(application_id, author_id)))
);

CREATE OR REPLACE FUNCTION public.bulk_skip_reason(_app uuid, _channel text, _demo boolean)
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE a public.applications%ROWTYPE; c public.candidates%ROWTYPE; dest text;
BEGIN
 SELECT * INTO a FROM public.applications WHERE id=_app;
 IF NOT FOUND THEN RETURN 'Applicant unavailable'; END IF;
 IF a.status='do_not_hire' THEN RETURN 'Do Not Hire'; END IF;
 IF a.archived_at IS NOT NULL OR a.merged_into_id IS NOT NULL THEN RETURN 'Archived applicant'; END IF;
 IF a.candidate_id IS NOT NULL THEN SELECT * INTO c FROM public.candidates WHERE id=a.candidate_id AND org_id=a.org_id; END IF;
 IF _channel='sms' THEN
  dest:=public.bulk_phone(a.phone);
  IF c.sms_opted_out_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.sms_opt_outs o WHERE o.org_id=a.org_id AND public.bulk_phone(o.phone)=dest) THEN RETURN 'Text opt-out'; END IF;
  -- Same rule as the welcome text: this application's own consent choice decides, in Demo and Live.
  IF NOT coalesce(c.sms_opt_in,false)
     OR (a.profile->>'sms_consent' = 'false' AND NOT coalesce(c.consent_source LIKE 'sms_start:%', false))
  THEN RETURN 'Candidate hasn''t agreed to texts'; END IF;
  IF dest IS NULL AND NOT _demo THEN RETURN 'No valid mobile number'; END IF;
 ELSE
  dest:=lower(btrim(a.email));
  IF dest IS NULL OR dest!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' THEN RETURN 'No valid email address'; END IF;
  IF c.email_opted_out_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.email_opt_outs o WHERE o.org_id=a.org_id AND lower(btrim(o.email))=dest) THEN RETURN 'Email opt-out'; END IF;
  IF NOT _demo THEN RETURN 'Live bulk email service not configured'; END IF;
 END IF;
 RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.confirm_assistant_action(_org uuid, _id uuid, _cancel boolean DEFAULT false, _confirm_rejection boolean DEFAULT false)
 RETURNS assistant_actions LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
 IF a.action_type='interview' AND (SELECT email_mode FROM public.messaging_settings WHERE org_id=_org) IS DISTINCT FROM a.details->>'emailMode' THEN RAISE EXCEPTION 'Email mode changed. Ask for a new proposal'; END IF;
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
   IF coalesce(to_jsonb(ap.rating),'null'::jsonb) IS DISTINCT FROM a.details->'previousRating' THEN RAISE EXCEPTION 'Rating changed. Ask for a new proposal'; END IF;
   UPDATE public.applications SET rating=(a.details->>'rating')::integer WHERE id=ap.id AND org_id=_org;
  ELSIF a.action_type='interview' THEN
   t:=(a.details->>'startsAt')::timestamptz;
   IF t IS NULL OR t<=now() THEN RAISE EXCEPTION 'Choose a future interview time'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(ap.dealership_id::text, 17));
   SELECT * INTO st FROM public.dealerships WHERE id=ap.dealership_id AND org_id=_org;
   IF EXISTS(SELECT 1 FROM public.interviews i JOIN public.applications x ON x.id=i.application_id WHERE i.org_id=_org AND x.dealership_id=ap.dealership_id AND i.status='scheduled' AND i.starts_at<t+make_interval(mins=>coalesce(st.interview_minutes,30)) AND i.starts_at+make_interval(mins=>coalesce(i.duration_min,30))>t) THEN RAISE EXCEPTION 'That interview time is no longer available'; END IF;
   INSERT INTO public.interviews(org_id,application_id,starts_at,created_by,duration_min,location,source) VALUES(_org,ap.id,t,auth.uid(),coalesce(st.interview_minutes,30),coalesce(nullif(st.address,''),st.name),'manual') RETURNING id INTO iv;
   -- Booking never moves the stage; Ask proposes the stage move as its own confirmable step.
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
END $function$;