ALTER TABLE public.applications ADD COLUMN IF NOT EXISTS assigned_recruiter uuid;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS unread_for uuid;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS read_at timestamptz;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS reply_alert_claimed_at timestamptz;
CREATE OR REPLACE FUNCTION public.default_applicant_recruiter(_org uuid,_job uuid,_store uuid) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE chosen uuid; contact_phone text;
BEGIN
 SELECT j.escalation_user_id,j.escalation_phone INTO chosen,contact_phone FROM public.jobs j WHERE j.id=_job AND j.org_id=_org;
 IF chosen IS NOT NULL AND public.is_org_member(_org,chosen) AND public.can_access_store(_org,_store,chosen) THEN RETURN chosen; END IF;
 SELECT CASE WHEN count(*)=1 THEN (array_agg(m.user_id))[1] ELSE NULL END INTO chosen FROM public.org_members m WHERE m.org_id=_org AND nullif(public.norm_phone(contact_phone),'') IS NOT NULL AND public.norm_phone(m.phone)=public.norm_phone(contact_phone) AND public.can_access_store(_org,_store,m.user_id);
 IF chosen IS NOT NULL THEN RETURN chosen; END IF;
 SELECT m.user_id INTO chosen FROM public.org_members m JOIN public.dealerships d ON d.id=_store AND d.org_id=_org WHERE m.org_id=_org AND m.role IN ('recruiter','group_admin') AND public.can_access_store(_org,_store,m.user_id) ORDER BY CASE WHEN EXISTS(SELECT 1 FROM public.org_member_scopes s WHERE s.member_id=m.id AND s.org_id=_org AND (s.dealership_id=_store OR s.region_id=d.region_id)) THEN 0 ELSE 1 END,CASE m.role WHEN 'recruiter' THEN 0 ELSE 1 END,m.created_at,m.id LIMIT 1;
 RETURN chosen;
END $$;
REVOKE ALL ON FUNCTION public.default_applicant_recruiter(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.default_applicant_recruiter(uuid,uuid,uuid) TO service_role;
UPDATE public.applications SET assigned_recruiter=public.default_applicant_recruiter(org_id,job_id,dealership_id) WHERE assigned_recruiter IS NULL;
CREATE OR REPLACE FUNCTION public.assign_applicant_recruiter() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF NEW.assigned_recruiter IS NULL THEN NEW.assigned_recruiter:=public.default_applicant_recruiter(NEW.org_id,NEW.job_id,NEW.dealership_id); END IF;
 IF NEW.assigned_recruiter IS NOT NULL AND (NOT public.is_org_member(NEW.org_id,NEW.assigned_recruiter) OR NOT public.can_access_store(NEW.org_id,NEW.dealership_id,NEW.assigned_recruiter)) THEN RAISE EXCEPTION 'Recruiter must belong to this group and have access to this store'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER assign_applicant_recruiter BEFORE INSERT OR UPDATE OF assigned_recruiter,org_id,job_id,dealership_id ON public.applications FOR EACH ROW EXECUTE FUNCTION public.assign_applicant_recruiter();
CREATE OR REPLACE FUNCTION public.mark_inbound_unread() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE a public.applications; BEGIN
 SELECT * INTO a FROM public.applications WHERE id=NEW.application_id AND org_id=NEW.org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Message must belong to the applicant group'; END IF;
 NEW.unread_for:=NULL; NEW.read_at:=NULL; NEW.reply_alert_claimed_at:=NULL;
 IF NEW.direction='in' AND NEW.party='candidate' THEN NEW.unread_for:=a.assigned_recruiter; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER mark_inbound_unread BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.mark_inbound_unread();
CREATE INDEX messages_unread_inbox ON public.messages(org_id,unread_for,created_at DESC) WHERE direction='in' AND party='candidate' AND read_at IS NULL;
CREATE OR REPLACE FUNCTION public.read_applicant_replies(_org uuid,_app uuid,_ids uuid[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE n integer; BEGIN
 IF auth.uid() IS NULL OR NOT public.is_org_member(_org,auth.uid()) OR NOT public.can_access_application(_app,auth.uid()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 UPDATE public.messages SET read_at=now() WHERE org_id=_org AND application_id=_app AND id=ANY(_ids) AND unread_for=auth.uid() AND read_at IS NULL AND direction='in' AND party='candidate'; GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.read_applicant_replies(uuid,uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_applicant_replies(uuid,uuid,uuid[]) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.reply_inbox(_org uuid) RETURNS TABLE(application_id uuid,full_name text,store_name text,body text,channel text,latest_at timestamptz,unread_count bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH replies AS (SELECT m.*,a.full_name,d.name store_name FROM public.messages m JOIN public.applications a ON a.id=m.application_id AND a.org_id=m.org_id JOIN public.dealerships d ON d.id=a.dealership_id AND d.org_id=a.org_id WHERE m.org_id=_org AND public.is_org_member(_org,auth.uid()) AND m.unread_for=auth.uid() AND m.read_at IS NULL AND m.direction='in' AND m.party='candidate' AND a.archived_at IS NULL AND a.merged_into_id IS NULL AND public.can_access_application(a.id,auth.uid())) SELECT DISTINCT ON (r.application_id) r.application_id,r.full_name,r.store_name,r.body,r.channel,r.created_at,count(*) OVER(PARTITION BY r.application_id) FROM replies r ORDER BY r.application_id,r.created_at DESC,r.id;
$$;
REVOKE ALL ON FUNCTION public.reply_inbox(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reply_inbox(uuid) TO authenticated,service_role;