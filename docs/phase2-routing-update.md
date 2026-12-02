# Phase 2 routing update: departments, HR approval, reminder fix

**Status:** applied 2026-11-13. Lovable ran a reviewed version (drizzle/migrations/0087_division_access_hr_approval_recruiter_holds.sql): same rules, plus approval records can't be edited or deleted, the talent-pool and add-applicant policies also check departments, and the reminder text claim/delivery skip held applicants.

## What it does

1. **Departments.** A GM or hiring manager can be limited to some divisions (Fixed Ops, Variable Ops, General & Admin).
   They then only see applicants for jobs in those divisions. Nobody changes until HR sets it on the Team page.
2. **HR approval.** When a group turns on "Offers and hires need HR approval", managers can't move someone to
   Offer Pending or Hired until HR approves. HR can always do it themselves. Off by default.
3. **Reminder fix.** The daily manager reminder text and Ask nudges skip applicants still with the recruiter
   (Settings > Applicant routing, recruiter screens first). HR still sees them.

## Prompt to paste into Lovable

> Please run this migration exactly as written, then confirm it ran without errors. Don't change any app code.
>
> ```sql
-- Phase 2: departments, HR approval for offers/hires, reminders skip applicants still with the recruiter.
-- Safe to run twice.

-- 1. Departments: a GM or hiring manager can be limited to some divisions (fixed_ops, variable, general).
--    Empty or null = every division, which is how everyone works today.
ALTER TABLE public.org_members ADD COLUMN IF NOT EXISTS divisions text[];

CREATE OR REPLACE FUNCTION public.can_access_division(_org uuid, _job uuid, _uid uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT public.is_platform_admin(_uid) OR NOT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.org_id = _org AND m.user_id = _uid
      AND m.role IN ('dealer_manager','hiring_manager')
      AND coalesce(cardinality(m.divisions), 0) > 0
      AND _job IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = _job AND j.division = ANY(m.divisions))
  )
$$;

CREATE OR REPLACE FUNCTION public.can_access_application(_app uuid, _uid uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.applications a
    WHERE a.id = _app AND public.is_org_member(a.org_id, _uid)
      AND public.can_access_store(a.org_id, a.dealership_id, _uid)
      AND public.can_access_division(a.org_id, a.job_id, _uid)
  )
$$;

DROP POLICY IF EXISTS "scoped read applications" ON public.applications;
DROP POLICY IF EXISTS "scoped update applications" ON public.applications;
DROP POLICY IF EXISTS "scoped delete applications" ON public.applications;
CREATE POLICY "scoped read applications" ON public.applications FOR SELECT TO authenticated
  USING (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id, auth.uid()) AND public.can_access_store(org_id, dealership_id, auth.uid()) AND public.can_access_division(org_id, job_id, auth.uid())));
CREATE POLICY "scoped update applications" ON public.applications FOR UPDATE TO authenticated
  USING (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id, auth.uid()) AND public.can_access_store(org_id, dealership_id, auth.uid()) AND public.can_access_division(org_id, job_id, auth.uid())))
  WITH CHECK (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id, auth.uid()) AND public.can_access_store(org_id, dealership_id, auth.uid()) AND public.can_access_division(org_id, job_id, auth.uid())));
CREATE POLICY "scoped delete applications" ON public.applications FOR DELETE TO authenticated
  USING (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id, auth.uid()) AND public.can_access_store(org_id, dealership_id, auth.uid()) AND public.can_access_division(org_id, job_id, auth.uid())));

-- 2. HR approval: when the group turns on "Offers and hires need HR approval"
--    (messaging_settings.automations.approvals.offers), only HR can move someone to Offer Pending
--    or Hired until HR has approved them (an 'offer_approved' timeline event).
CREATE OR REPLACE FUNCTION public.needs_hr_approval(_app uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.applications a JOIN public.messaging_settings s ON s.org_id = a.org_id
    WHERE a.id = _app AND coalesce(s.automations->'approvals'->>'offers', 'false') = 'true'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.application_events e WHERE e.application_id = _app AND e.kind = 'offer_approved'
  )
$$;

CREATE OR REPLACE FUNCTION public.guard_hr_approval()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
begin
  if NEW.status in ('offer','hired') and (TG_OP = 'INSERT' or OLD.status is distinct from NEW.status)
     and auth.uid() is not null
     and not public.can_post_jobs(NEW.org_id, auth.uid()) and not public.is_platform_admin(auth.uid())
     and public.needs_hr_approval(NEW.id) then
    raise exception 'HR needs to approve this offer first';
  end if;
  return NEW;
end $$;
REVOKE ALL ON FUNCTION public.guard_hr_approval() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS guard_hr_approval ON public.applications;
CREATE TRIGGER guard_hr_approval BEFORE INSERT OR UPDATE OF status ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_hr_approval();

-- Only HR (or hireme itself) can record an approval on the timeline.
CREATE OR REPLACE FUNCTION public.guard_approval_events()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
begin
  if NEW.kind = 'offer_approved' and auth.uid() is not null
     and not public.can_post_jobs(NEW.org_id, auth.uid()) and not public.is_platform_admin(auth.uid()) then
    raise exception 'Only HR can approve offers';
  end if;
  return NEW;
end $$;
REVOKE ALL ON FUNCTION public.guard_approval_events() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS guard_approval_events ON public.application_events;
CREATE TRIGGER guard_approval_events BEFORE INSERT ON public.application_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_approval_events();

-- 3. Recruiter screens first: true while an applicant is still with the recruiter
--    (same rule as src/lib/routing.ts isHeld). Manager reminders and Ask nudges skip them.
CREATE OR REPLACE FUNCTION public.application_with_recruiter(_app uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.applications a
    JOIN public.messaging_settings s ON s.org_id = a.org_id
    CROSS JOIN LATERAL (SELECT coalesce(
      s.automations->'routing'->'jobs'->(a.job_id::text),
      s.automations->'routing'->'stores'->(a.dealership_id::text),
      s.automations->'routing'->'screenFirst') AS m) x
    WHERE a.id = _app AND a.status IN ('new','screening')
      AND x.m->>'mode' = 'recruiter'
      AND (x.m->>'since' IS NULL OR a.created_at >= (x.m->>'since')::timestamptz)
      AND NOT EXISTS (SELECT 1 FROM public.application_events e WHERE e.application_id = a.id AND e.kind = 'handoff')
  )
$$;
REVOKE ALL ON FUNCTION public.application_with_recruiter(uuid) FROM anon;

CREATE OR REPLACE FUNCTION public.build_assistant_nudges(_org uuid,_uid uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE g record; keep uuid[]:='{}'; saved uuid;
BEGIN
 IF NOT public.is_org_member(_org,_uid) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_org::text||_uid::text,0));
 FOR g IN
 WITH visible AS (
  SELECT a.*, d.name store_name FROM public.applications a JOIN public.dealerships d ON d.id=a.dealership_id AND d.org_id=a.org_id
  WHERE a.org_id=_org AND a.archived_at IS NULL AND a.merged_into_id IS NULL AND NOT a.in_talent_pool
  AND public.can_assistant_action(_org,a.id,'note','{}'::jsonb,_uid)
  AND NOT (public.application_with_recruiter(a.id) AND NOT public.can_post_jobs(_org,_uid) AND NOT public.is_platform_admin(_uid))
 ), contact AS (
  SELECT a.*, greatest(a.created_at,coalesce((SELECT max(coalesce(m.sent_at,m.created_at)) FROM public.messages m WHERE m.org_id=_org AND m.application_id=a.id AND m.party='candidate' AND m.direction='out' AND m.status IN ('sent','delivered','simulated')),a.created_at)) last_contact,
  EXISTS(SELECT 1 FROM public.messages m WHERE m.org_id=_org AND m.application_id=a.id AND m.party='candidate' AND m.direction='out' AND m.status IN ('sent','delivered','simulated')) contacted FROM visible a
 ), situations AS (
  SELECT 'no_contact'::text kind,a.id,a.job_id,a.dealership_id,a.store_name,NULL::uuid interview_id,a.last_contact::text evidence
  FROM contact a WHERE a.status IN ('new','screening','interview','interview_complete','offer') AND a.last_contact<=now()-interval '4 days'
  UNION ALL SELECT 'new_uncontacted',a.id,a.job_id,a.dealership_id,a.store_name,NULL::uuid,a.created_at::text FROM contact a
  WHERE a.status='new' AND NOT a.contacted AND a.created_at<=now()-interval '24 hours'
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
> ```

## How to check it worked

- Nothing should look different yet: every member's divisions start empty (all divisions), and approval starts off.
