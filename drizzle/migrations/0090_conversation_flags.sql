CREATE TABLE IF NOT EXISTS public.conversation_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES public.applications(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (reason IN ('pay_benefits','frustrated','asked_person','handoff_topic','off_topic','unsure')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid
);
CREATE UNIQUE INDEX IF NOT EXISTS conversation_flags_msg_reason ON public.conversation_flags(message_id, reason);
CREATE INDEX IF NOT EXISTS conversation_flags_open ON public.conversation_flags(org_id, application_id) WHERE resolved_at IS NULL;

GRANT SELECT, UPDATE ON public.conversation_flags TO authenticated;
GRANT ALL ON public.conversation_flags TO service_role;
ALTER TABLE public.conversation_flags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "scoped read conversation flags" ON public.conversation_flags FOR SELECT TO authenticated
USING (public.is_platform_admin(auth.uid()) OR (public.is_org_member(org_id, auth.uid()) AND public.can_access_application(application_id, auth.uid())));

CREATE POLICY "hr resolves conversation flags" ON public.conversation_flags FOR UPDATE TO authenticated
USING (public.is_platform_admin(auth.uid()) OR (public.can_post_jobs(org_id, auth.uid()) AND public.can_access_application(application_id, auth.uid())))
WITH CHECK (resolved_by = auth.uid() AND resolved_at IS NOT NULL);

-- Only resolution fields may change from the app.
CREATE OR REPLACE FUNCTION public.guard_conversation_flag() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
  IF NEW.org_id <> OLD.org_id OR NEW.application_id <> OLD.application_id OR NEW.message_id IS DISTINCT FROM OLD.message_id
     OR NEW.reason <> OLD.reason OR NEW.created_at <> OLD.created_at OR OLD.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'Only open flags can be marked OK.';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_conversation_flag ON public.conversation_flags;
CREATE TRIGGER guard_conversation_flag BEFORE UPDATE ON public.conversation_flags FOR EACH ROW EXECUTE FUNCTION public.guard_conversation_flag();

-- Latest applicant-thread message per applicant; runs as the caller so RLS decides reach.
CREATE OR REPLACE FUNCTION public.penny_conversations(_org uuid)
RETURNS TABLE(application_id uuid, full_name text, store_id uuid, store_name text, last_body text, last_at timestamptz, ai_paused boolean, needs_attention text, open_flags text[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH last AS (
    SELECT DISTINCT ON (m.application_id) m.application_id, m.body, m.created_at
    FROM public.messages m
    WHERE m.org_id = _org AND m.party = 'candidate' AND m.channel = 'sms'
    ORDER BY m.application_id, m.created_at DESC
  )
  SELECT a.id, a.full_name, a.dealership_id, d.name, l.body, l.created_at, a.ai_paused_at IS NOT NULL, a.needs_attention,
    COALESCE((SELECT array_agg(DISTINCT f.reason) FROM public.conversation_flags f WHERE f.application_id = a.id AND f.resolved_at IS NULL), '{}')
  FROM last l
  JOIN public.applications a ON a.id = l.application_id AND a.org_id = _org AND a.archived_at IS NULL
  LEFT JOIN public.dealerships d ON d.id = a.dealership_id
  ORDER BY l.created_at DESC
  LIMIT 1000
$$;
GRANT EXECUTE ON FUNCTION public.penny_conversations(uuid) TO authenticated;