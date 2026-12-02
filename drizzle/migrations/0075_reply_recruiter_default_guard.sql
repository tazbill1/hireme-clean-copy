CREATE OR REPLACE FUNCTION public.default_applicant_recruiter(_org uuid,_job uuid,_store uuid) RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE chosen uuid; contact_phone text; contact_name text; contact_id uuid; n integer;
BEGIN
 SELECT j.escalation_user_id,j.escalation_phone,j.escalation_name INTO contact_id,contact_phone,contact_name FROM public.jobs j WHERE j.id=_job AND j.org_id=_org;
 IF contact_id IS NOT NULL THEN
  IF public.is_org_member(_org,contact_id) AND public.can_access_store(_org,_store,contact_id) THEN RETURN contact_id; END IF;
  RETURN NULL;
 END IF;
 IF nullif(btrim(contact_phone),'') IS NOT NULL OR nullif(btrim(contact_name),'') IS NOT NULL THEN
  SELECT count(*),(array_agg(m.user_id))[1] INTO n,chosen FROM public.org_members m WHERE m.org_id=_org AND public.can_access_store(_org,_store,m.user_id) AND ((nullif(public.norm_phone(contact_phone),'') IS NOT NULL AND public.norm_phone(m.phone)=public.norm_phone(contact_phone)) OR (nullif(btrim(contact_phone),'') IS NULL AND lower(btrim(m.email))=lower(btrim(contact_name))));
  IF n=1 THEN RETURN chosen; END IF;
  RETURN NULL;
 END IF;
 SELECT d.escalation_phone,d.escalation_name INTO contact_phone,contact_name FROM public.dealerships d WHERE d.id=_store AND d.org_id=_org;
 IF nullif(btrim(contact_phone),'') IS NOT NULL OR nullif(btrim(contact_name),'') IS NOT NULL THEN
  SELECT count(*),(array_agg(m.user_id))[1] INTO n,chosen FROM public.org_members m WHERE m.org_id=_org AND m.role IN ('recruiter','group_admin') AND public.can_access_store(_org,_store,m.user_id) AND ((nullif(public.norm_phone(contact_phone),'') IS NOT NULL AND public.norm_phone(m.phone)=public.norm_phone(contact_phone)) OR (nullif(btrim(contact_phone),'') IS NULL AND lower(btrim(m.email))=lower(btrim(contact_name))));
  IF n=1 THEN RETURN chosen; END IF;
  RETURN NULL;
 END IF;
 SELECT count(*),(array_agg(m.user_id))[1] INTO n,chosen FROM public.org_members m JOIN public.org_member_scopes s ON s.member_id=m.id AND s.org_id=m.org_id JOIN public.dealerships d ON d.id=_store AND d.org_id=_org WHERE m.org_id=_org AND m.role IN ('recruiter','group_admin') AND public.can_access_store(_org,_store,m.user_id) AND (s.dealership_id=_store OR s.region_id=d.region_id);
 IF n=1 THEN RETURN chosen; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.default_applicant_recruiter(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.default_applicant_recruiter(uuid,uuid,uuid) TO service_role;