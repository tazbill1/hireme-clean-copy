ALTER POLICY "org members upload resumes" ON storage.objects WITH CHECK (
  bucket_id = 'resumes'
  AND lower(name) ~ '\.(pdf|doc|docx|jpg|jpeg|png|heic)$'
  AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
  AND (storage.foldername(name))[2] ~ '^[0-9a-f-]{36}$'
  AND EXISTS (SELECT 1 FROM public.applications a WHERE a.id::text = (storage.foldername(name))[2] AND a.org_id::text = (storage.foldername(name))[1] AND public.can_access_application(a.id, auth.uid()))
  AND (public.is_platform_admin(auth.uid()) OR (public.is_org_member(((storage.foldername(name))[1])::uuid, auth.uid()) AND (public.has_org_role(((storage.foldername(name))[1])::uuid, auth.uid(), 'group_admin'::public.org_role) OR public.has_org_role(((storage.foldername(name))[1])::uuid, auth.uid(), 'recruiter'::public.org_role) OR public.can_access_application(((storage.foldername(name))[2])::uuid, auth.uid()))))
);
DO $repair$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('public.merge_duplicate(uuid,uuid)'::regprocedure) INTO definition;
  definition := replace(definition, 'ai_summary = coalesce(nullif(btrim(k.ai_summary), ''''), o.ai_summary)', 'ai_summary = coalesce(case when nullif(btrim(k.ai_summary), '''') is not null then k.ai_summary end, o.ai_summary)');
  EXECUTE definition;
END $repair$;