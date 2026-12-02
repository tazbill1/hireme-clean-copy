ALTER TABLE public.recruiting_events ADD COLUMN IF NOT EXISTS general_application_enabled boolean NOT NULL DEFAULT true;
CREATE TABLE public.recruiting_event_visits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES public.organizations(id), event_id uuid NOT NULL REFERENCES public.recruiting_events(id), session_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(event_id,session_id)
);
GRANT SELECT ON public.recruiting_event_visits TO authenticated;
GRANT ALL ON public.recruiting_event_visits TO service_role;
ALTER TABLE public.recruiting_event_visits ENABLE ROW LEVEL SECURITY;
CREATE POLICY "full scope event traffic" ON public.recruiting_event_visits FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.recruiting_events e WHERE e.id=event_id AND e.org_id=org_id AND public.can_read_event_scope(e.org_id,e.coverage_mode,e.covered_store_ids,e.region_id,e.store_id,auth.uid()) AND NOT EXISTS (SELECT 1 FROM public.event_scope_stores(e.org_id,e.coverage_mode,e.covered_store_ids,e.region_id,e.store_id) s WHERE NOT public.can_access_store(e.org_id,s,auth.uid()))));
CREATE OR REPLACE VIEW public.recruiting_event_visit_counts WITH (security_invoker=true) AS SELECT org_id,event_id,count(*)::integer AS visits FROM public.recruiting_event_visits GROUP BY org_id,event_id;
GRANT SELECT ON public.recruiting_event_visit_counts TO authenticated,service_role;
CREATE TABLE public.event_general_jobs (org_id uuid NOT NULL REFERENCES public.organizations(id), store_id uuid PRIMARY KEY REFERENCES public.dealerships(id), job_id uuid NOT NULL REFERENCES public.jobs(id));
GRANT ALL ON public.event_general_jobs TO service_role;
ALTER TABLE public.event_general_jobs ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.event_general_job(_event uuid,_store uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE e public.recruiting_events; j uuid;
BEGIN
 SELECT * INTO e FROM public.recruiting_events WHERE id=_event AND is_active AND general_application_enabled;
 IF e.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.event_scope_stores(e.org_id,e.coverage_mode,e.covered_store_ids,e.region_id,e.store_id) s WHERE s=_store) THEN RAISE EXCEPTION 'This event is not accepting general applications for that store'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_store::text,0));
 SELECT job_id INTO j FROM public.event_general_jobs WHERE store_id=_store AND org_id=e.org_id;
 IF j IS NULL THEN
 INSERT INTO public.jobs(org_id,dealership_id,title,description,status) VALUES(e.org_id,_store,'General application','General interest application from a recruiting event.','closed') RETURNING id INTO j;
 INSERT INTO public.event_general_jobs(org_id,store_id,job_id) VALUES(e.org_id,_store,j);
 END IF;
 RETURN j;
END $$;
REVOKE ALL ON FUNCTION public.event_general_job(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.event_general_job(uuid,uuid) TO service_role;
COMMENT ON TABLE public.recruiting_event_visits IS 'One landing-page visit per browser session per event; no personal information or historical backfill.';
COMMENT ON TABLE public.event_general_jobs IS 'Internal closed job anchors for event general applications; never advertised as open jobs.';