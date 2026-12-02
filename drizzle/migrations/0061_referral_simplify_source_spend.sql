CREATE TABLE IF NOT EXISTS public.source_spend (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source text NOT NULL,
  month date NOT NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, source, month)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.source_spend TO authenticated;
GRANT ALL ON public.source_spend TO service_role;
ALTER TABLE public.source_spend ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read source spend" ON public.source_spend FOR SELECT TO authenticated
  USING (public.is_org_member(org_id, auth.uid()) OR public.is_platform_admin(auth.uid()));
CREATE POLICY "HR adds source spend" ON public.source_spend FOR INSERT TO authenticated
  WITH CHECK (public.can_post_jobs(org_id, auth.uid()));
CREATE POLICY "HR edits source spend" ON public.source_spend FOR UPDATE TO authenticated
  USING (public.can_post_jobs(org_id, auth.uid())) WITH CHECK (public.can_post_jobs(org_id, auth.uid()));
CREATE POLICY "HR removes source spend" ON public.source_spend FOR DELETE TO authenticated
  USING (public.can_post_jobs(org_id, auth.uid()));

-- Closed per-store "General application" job, shared with event general applications.
CREATE OR REPLACE FUNCTION public.store_general_job(_store uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE o uuid; j uuid;
BEGIN
  SELECT org_id INTO o FROM public.dealerships WHERE id = _store;
  IF o IS NULL THEN RAISE EXCEPTION 'Store not found'; END IF;
  IF auth.uid() IS NOT NULL AND NOT public.can_access_store(o, _store, auth.uid()) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_store::text, 0));
  SELECT job_id INTO j FROM public.event_general_jobs WHERE store_id = _store AND org_id = o;
  IF j IS NULL THEN
    INSERT INTO public.jobs(org_id, dealership_id, title, description, status)
      VALUES (o, _store, 'General application', 'General interest application.', 'closed') RETURNING id INTO j;
    INSERT INTO public.event_general_jobs(org_id, store_id, job_id) VALUES (o, _store, j);
  END IF;
  RETURN j;
END $$;
REVOKE ALL ON FUNCTION public.store_general_job(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.store_general_job(uuid) TO authenticated, service_role;

COMMENT ON TABLE public.referral_drawings IS 'DEPRECATED: quarterly drawing removed from the referral program';
COMMENT ON TABLE public.referral_drawing_entries IS 'DEPRECATED: quarterly drawing removed from the referral program';
COMMENT ON COLUMN public.referral_settings.drawing_enabled IS 'DEPRECATED: quarterly drawing removed';
COMMENT ON COLUMN public.referral_settings.drawing_amount IS 'DEPRECATED: quarterly drawing removed';
ALTER TABLE public.referral_settings ALTER COLUMN drawing_enabled SET DEFAULT false;