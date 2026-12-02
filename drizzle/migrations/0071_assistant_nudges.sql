CREATE TABLE public.assistant_nudges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES public.organizations(id), user_id uuid NOT NULL,
 nudge_type text NOT NULL CHECK(nudge_type IN ('no_contact','no_interviewer','no_feedback','offer_pending','new_uncontacted')),
 application_ids uuid[] NOT NULL DEFAULT '{}', job_ids uuid[] NOT NULL DEFAULT '{}', interview_ids uuid[] NOT NULL DEFAULT '{}',
 message text NOT NULL, status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','acted on','dismissed','snoozed')),
 snooze_until timestamptz, fingerprint text NOT NULL, active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org_id,user_id,nudge_type,fingerprint)
);
GRANT SELECT ON public.assistant_nudges TO authenticated;
GRANT ALL ON public.assistant_nudges TO service_role;
ALTER TABLE public.assistant_nudges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own actionable nudges" ON public.assistant_nudges FOR SELECT TO authenticated USING (
 user_id=auth.uid() AND public.is_org_member(org_id,auth.uid()) AND NOT EXISTS (
 SELECT 1 FROM unnest(application_ids) target(id) WHERE NOT public.can_assistant_action(org_id,target.id,'note','{}'::jsonb,auth.uid())
 OR NOT EXISTS(SELECT 1 FROM public.applications a WHERE a.id=target.id AND a.org_id=assistant_nudges.org_id AND a.archived_at IS NULL AND a.merged_into_id IS NULL)));
CREATE INDEX assistant_nudges_inbox ON public.assistant_nudges(org_id,user_id,status) WHERE active;

CREATE FUNCTION public.build_assistant_nudges(_org uuid,_uid uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE g record; keep uuid[]:='{}'; saved uuid;
BEGIN
 IF NOT public.is_org_member(_org,_uid) THEN RETURN; END IF;
 FOR g IN
 WITH visible AS (
  SELECT a.*, d.name store_name FROM public.applications a JOIN public.dealerships d ON d.id=a.dealership_id AND d.org_id=a.org_id
  WHERE a.org_id=_org AND a.archived_at IS NULL AND a.merged_into_id IS NULL AND NOT a.in_talent_pool
  AND public.can_assistant_action(_org,a.id,'note','{}'::jsonb,_uid)
 ), contact AS (
  SELECT a.*, greatest(a.created_at,coalesce((SELECT max(coalesce(m.sent_at,m.created_at)) FROM public.messages m WHERE m.org_id=_org AND m.application_id=a.id AND m.party='candidate' AND m.direction='out' AND m.status IN ('sent','delivered','simulated')),a.created_at)) last_contact,
  EXISTS(SELECT 1 FROM public.messages m WHERE m.org_id=_org AND m.application_id=a.id AND m.party='candidate' AND m.direction='out' AND m.status IN ('sent','delivered','simulated')) contacted FROM visible a
 ), situations AS (
  SELECT 'no_contact'::text kind,a.id,a.job_id,a.dealership_id,a.store_name,NULL::uuid interview_id,a.last_contact::text evidence
  FROM contact a WHERE a.status IN ('new','screening','interview','interview_complete','offer') AND a.last_contact<=now()-interval '4 days'
  UNION ALL SELECT 'new_uncontacted',a.id,a.job_id,a.dealership_id,a.store_name,NULL::uuid,a.created_at::text FROM contact a
  WHERE a.status='new' AND NOT a.contacted AND a.created_at<=now()-interval '24 hours' AND a.created_at>now()-interval '4 days'
  UNION ALL SELECT 'offer_pending',a.id,a.job_id,a.dealership_id,a.store_name,NULL::uuid,a.status_changed_at::text FROM visible a
  WHERE a.status='offer' AND a.status_changed_at<now()-interval '5 days'
  UNION ALL SELECT 'no_interviewer',a.id,a.job_id,a.dealership_id,a.store_name,i.id,i.starts_at::text FROM visible a JOIN public.interviews i ON i.application_id=a.id AND i.org_id=_org
  WHERE i.status='scheduled' AND i.starts_at>now() AND i.starts_at<=now()+interval '24 hours'
  AND NOT EXISTS(SELECT 1 FROM public.messages m WHERE m.org_id=_org AND m.application_id=a.id AND m.party='manager' AND m.channel='email' AND m.purpose LIKE 'staff-interview-'||i.id::text||'-'||(extract(epoch from i.starts_at)*1000)::bigint::text||'-%' AND m.status IN ('sent','delivered','simulated'))
  UNION ALL SELECT 'no_feedback',a.id,a.job_id,a.dealership_id,a.store_name,i.id,i.starts_at::text FROM visible a JOIN public.interviews i ON i.application_id=a.id AND i.org_id=_org
  WHERE i.status IN ('scheduled','completed') AND i.starts_at+make_interval(mins=>i.duration_min)<now()-interval '2 days'
  AND public.can_interview_feedback(_org,i.id,_uid)
  AND NOT EXISTS(SELECT 1 FROM public.interview_scorecards s WHERE s.org_id=_org AND s.interview_id=i.id AND (s.submitted_at IS NOT NULL OR s.feedback_updated_at IS NOT NULL))
 ) SELECT kind,dealership_id,store_name,array_agg(DISTINCT id ORDER BY id) apps,array_agg(DISTINCT job_id ORDER BY job_id) jobs,
 coalesce(array_agg(DISTINCT interview_id ORDER BY interview_id) FILTER(WHERE interview_id IS NOT NULL),'{}'::uuid[]) interviews,
 md5(string_agg(id::text||coalesce(interview_id::text,'')||evidence,'|' ORDER BY id,interview_id,evidence)) fingerprint,count(DISTINCT id) n
 FROM situations GROUP BY kind,dealership_id,store_name
 LOOP
  INSERT INTO public.assistant_nudges(org_id,user_id,nudge_type,application_ids,job_ids,interview_ids,message,fingerprint)
  VALUES(_org,_uid,g.kind,g.apps,g.jobs,g.interviews,
   CASE g.kind
    WHEN 'no_contact' THEN g.n||CASE WHEN g.n=1 THEN ' applicant at ' ELSE ' applicants at ' END||g.store_name||CASE WHEN g.n=1 THEN ' hasn''t' ELSE ' haven''t' END||' heard from us in 4 days.'
    WHEN 'new_uncontacted' THEN g.n||CASE WHEN g.n=1 THEN ' new applicant at ' ELSE ' new applicants at ' END||g.store_name||CASE WHEN g.n=1 THEN ' hasn''t' ELSE ' haven''t' END||' been contacted within 24 hours.'
    WHEN 'offer_pending' THEN g.n||CASE WHEN g.n=1 THEN ' applicant at ' ELSE ' applicants at ' END||g.store_name||CASE WHEN g.n=1 THEN ' has an offer' ELSE ' have offers' END||' pending for more than 5 days.'
    WHEN 'no_interviewer' THEN g.n||CASE WHEN g.n=1 THEN ' applicant at ' ELSE ' applicants at ' END||g.store_name||CASE WHEN g.n=1 THEN ' has an interview' ELSE ' have interviews' END||' in the next 24 hours without a confirmed interviewer.'
    ELSE g.n||CASE WHEN g.n=1 THEN ' applicant at ' ELSE ' applicants at ' END||g.store_name||' still need interview feedback after more than 2 days.' END,g.fingerprint)
  ON CONFLICT(org_id,user_id,nudge_type,fingerprint) DO UPDATE SET active=true,updated_at=now(),
   status=CASE WHEN NOT assistant_nudges.active OR (assistant_nudges.status='snoozed' AND assistant_nudges.snooze_until<=now()) THEN 'new' ELSE assistant_nudges.status END,
   snooze_until=CASE WHEN NOT assistant_nudges.active OR assistant_nudges.snooze_until<=now() THEN NULL ELSE assistant_nudges.snooze_until END
  RETURNING id INTO saved;
  keep:=array_append(keep,saved);
 END LOOP;
 UPDATE public.assistant_nudges SET active=false,updated_at=now() WHERE org_id=_org AND user_id=_uid AND active AND NOT(id=ANY(keep));
END $$;
REVOKE ALL ON FUNCTION public.build_assistant_nudges(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.build_assistant_nudges(uuid,uuid) TO service_role;

CREATE FUNCTION public.check_assistant_nudges(_org uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_org_member(_org,auth.uid()) THEN RAISE EXCEPTION 'You do not have access to this group'; END IF;
 PERFORM public.build_assistant_nudges(_org,auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.check_assistant_nudges(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.check_assistant_nudges(uuid) TO authenticated;

CREATE FUNCTION public.set_assistant_nudge_status(_org uuid,_id uuid,_status text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
 RAISE EXCEPTION 'Use the authenticated Ask service to update suggestions';
END $$;
REVOKE ALL ON FUNCTION public.set_assistant_nudge_status(uuid,uuid,text) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.daily_assistant_nudges() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE m record;
BEGIN
 FOR m IN SELECT org_id,user_id FROM public.org_members UNION SELECT o.id,p.user_id FROM public.organizations o CROSS JOIN public.platform_admins p LOOP
  PERFORM public.build_assistant_nudges(m.org_id,m.user_id);
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.daily_assistant_nudges() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.daily_assistant_nudges() TO service_role;