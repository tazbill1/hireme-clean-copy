-- Reviewed Phase 2: department access, HR approvals and recruiter-first reminders.
ALTER TABLE public.org_members ADD COLUMN IF NOT EXISTS divisions text[];

CREATE OR REPLACE FUNCTION public.can_access_division(_org uuid, _job uuid, _uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT public.is_platform_admin(_uid) OR (
 public.is_org_member(_org,_uid)
 AND (_job IS NULL OR EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=_job AND j.org_id=_org))
 AND NOT EXISTS(SELECT 1 FROM public.org_members m WHERE m.org_id=_org AND m.user_id=_uid
 AND m.role IN ('dealer_manager','hiring_manager') AND coalesce(cardinality(m.divisions),0)>0
 AND _job IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=_job AND j.org_id=_org AND coalesce(j.division,'general')=ANY(m.divisions))))
$$;
REVOKE ALL ON FUNCTION public.can_access_division(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_access_division(uuid,uuid,uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.can_access_application(_app uuid,_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.applications a WHERE a.id=_app
 AND public.is_org_member(a.org_id,_uid) AND public.can_access_store(a.org_id,a.dealership_id,_uid)
 AND public.can_access_division(a.org_id,a.job_id,_uid))
$$;

ALTER POLICY "scoped read applications" ON public.applications USING (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id,auth.uid()) AND public.can_access_store(org_id,dealership_id,auth.uid()) AND public.can_access_division(org_id,job_id,auth.uid())));
ALTER POLICY "scoped update applications" ON public.applications USING (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id,auth.uid()) AND public.can_access_store(org_id,dealership_id,auth.uid()) AND public.can_access_division(org_id,job_id,auth.uid()))) WITH CHECK (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id,auth.uid()) AND public.can_access_store(org_id,dealership_id,auth.uid()) AND public.can_access_division(org_id,job_id,auth.uid())));
ALTER POLICY "scoped delete applications" ON public.applications USING (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id,auth.uid()) AND public.can_access_store(org_id,dealership_id,auth.uid()) AND public.can_access_division(org_id,job_id,auth.uid())));
ALTER POLICY "regional pool read applications" ON public.applications USING (in_talent_pool AND public.is_org_member(org_id,auth.uid()) AND public.can_see_pool_region(org_id,talent_pool_region_id,auth.uid()) AND public.can_access_division(org_id,job_id,auth.uid()));
ALTER POLICY "members add applications" ON public.applications WITH CHECK ((public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id,auth.uid()) AND public.can_access_store(org_id,dealership_id,auth.uid()) AND public.can_access_division(org_id,job_id,auth.uid()))) AND (created_by IS NULL OR created_by=auth.uid()) AND (NOT created_manually OR created_by=auth.uid()));

CREATE OR REPLACE FUNCTION public.needs_hr_approval(_app uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.applications a JOIN public.messaging_settings s ON s.org_id=a.org_id
 WHERE a.id=_app AND coalesce(s.automations->'approvals'->>'offers','false')='true'
 AND NOT EXISTS(SELECT 1 FROM public.application_events e WHERE e.org_id=a.org_id AND e.application_id=a.id AND e.kind='offer_approved'))
$$;
REVOKE ALL ON FUNCTION public.needs_hr_approval(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.needs_hr_approval(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_hr_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('offer','hired') AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM NEW.status)
 AND auth.uid() IS NOT NULL AND NOT public.can_post_jobs(NEW.org_id,auth.uid()) AND NOT public.is_platform_admin(auth.uid())
 AND EXISTS(SELECT 1 FROM public.messaging_settings s WHERE s.org_id=NEW.org_id AND coalesce(s.automations->'approvals'->>'offers','false')='true')
 AND NOT EXISTS(SELECT 1 FROM public.application_events e WHERE e.org_id=NEW.org_id AND e.application_id=NEW.id AND e.kind='offer_approved') THEN
 RAISE EXCEPTION 'HR needs to approve this offer first';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_hr_approval() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS guard_hr_approval ON public.applications;
CREATE TRIGGER guard_hr_approval BEFORE INSERT OR UPDATE OF status ON public.applications FOR EACH ROW EXECUTE FUNCTION public.guard_hr_approval();

CREATE OR REPLACE FUNCTION public.guard_approval_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF TG_OP<>'INSERT' AND OLD.kind='offer_approved' THEN
 RAISE EXCEPTION 'Approval records cannot be changed or removed';
 END IF;
 IF TG_OP<>'DELETE' AND NEW.kind='offer_approved' THEN
 IF auth.uid() IS NOT NULL AND (NOT public.is_org_member(NEW.org_id,auth.uid()) OR NOT public.can_post_jobs(NEW.org_id,auth.uid())) AND NOT public.is_platform_admin(auth.uid()) THEN
 RAISE EXCEPTION 'Only HR can approve offers';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.applications a WHERE a.id=NEW.application_id AND a.org_id=NEW.org_id) THEN
 RAISE EXCEPTION 'Approval must belong to an applicant in this group';
 END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_approval_events() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS guard_approval_events ON public.application_events;
CREATE TRIGGER guard_approval_events BEFORE INSERT OR UPDATE OR DELETE ON public.application_events FOR EACH ROW EXECUTE FUNCTION public.guard_approval_events();

CREATE OR REPLACE FUNCTION public.application_with_recruiter(_app uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.applications a JOIN public.messaging_settings s ON s.org_id=a.org_id
 CROSS JOIN LATERAL (SELECT coalesce(s.automations->'routing'->'jobs'->(a.job_id::text),s.automations->'routing'->'stores'->(a.dealership_id::text),s.automations->'routing'->'screenFirst') AS m) x
 WHERE a.id=_app AND a.status IN ('new','screening') AND x.m->>'mode'='recruiter'
 AND (x.m->>'since' IS NULL OR a.created_at>=(x.m->>'since')::timestamptz)
 AND NOT EXISTS(SELECT 1 FROM public.application_events e WHERE e.org_id=a.org_id AND e.application_id=a.id AND e.kind='handoff'))
$$;
REVOKE ALL ON FUNCTION public.application_with_recruiter(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.application_with_recruiter(uuid) TO service_role;

-- Preserve the current nudge implementation, including confirmed-interviewer checks.
DO $patch$
DECLARE original text; updated text;
BEGIN
 original:=pg_get_functiondef('public.build_assistant_nudges(uuid,uuid)'::regprocedure);
 updated:=replace(original, 'AND public.can_assistant_action(_org,a.id,''note'',''{}''::jsonb,_uid)', 'AND public.can_assistant_action(_org,a.id,''note'',''{}''::jsonb,_uid) AND NOT (public.application_with_recruiter(a.id) AND NOT public.can_post_jobs(_org,_uid) AND NOT public.is_platform_admin(_uid))');
 IF updated=original THEN RAISE EXCEPTION 'Current nudge definition does not match the reviewed patch'; END IF;
 EXECUTE updated;
 original:=pg_get_functiondef('public.claim_hiring_reminder(uuid,uuid,timestamp with time zone)'::regprocedure);
 updated:=replace(original,'AND public.can_access_application(a.id,_uid) AND public.bulk_next_text_time','AND public.can_access_application(a.id,_uid) AND NOT public.application_with_recruiter(a.id) AND public.bulk_next_text_time');
 IF updated=original THEN RAISE EXCEPTION 'Current reminder definition does not match the reviewed patch'; END IF;
 EXECUTE updated;
 original:=pg_get_functiondef('public.hiring_reminder_deliverable(uuid,timestamp with time zone)'::regprocedure);
 updated:=replace(original,'OR NOT public.can_access_application(a.id,r.user_id) OR public.bulk_next_text_time','OR NOT public.can_access_application(a.id,r.user_id) OR public.application_with_recruiter(a.id) OR public.bulk_next_text_time');
 IF updated=original THEN RAISE EXCEPTION 'Current reminder delivery definition does not match the reviewed patch'; END IF;
 EXECUTE updated;
END $patch$;