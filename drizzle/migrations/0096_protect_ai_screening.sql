CREATE OR REPLACE FUNCTION public.guard_ai_screening_setting()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  previous jsonb;
  proposed jsonb;
BEGIN
  IF current_user = 'postgres' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN previous := OLD.automations -> 'aiScreening'; END IF;
  IF TG_OP <> 'DELETE' THEN proposed := NEW.automations -> 'aiScreening'; END IF;
  IF previous IS NOT DISTINCT FROM proposed THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  -- Other server settings may save an older copy of automations. Retain the
  -- current screening state, which has its own atomic update function.
  IF current_user = 'service_role' AND TG_OP <> 'DELETE' THEN
    NEW.automations := COALESCE(NEW.automations, '{}'::jsonb) - 'aiScreening';
    IF previous IS NOT NULL THEN
      NEW.automations := jsonb_set(NEW.automations, '{aiScreening}', previous, true);
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AI applicant screening must be changed from the store controls.' USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS guard_ai_screening_setting ON public.messaging_settings;
--> statement-breakpoint
CREATE TRIGGER guard_ai_screening_setting
BEFORE INSERT OR UPDATE OR DELETE ON public.messaging_settings
FOR EACH ROW EXECUTE FUNCTION public.guard_ai_screening_setting();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.set_store_ai_screening(_org uuid, _store uuid, _on boolean)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  store_key text := _store::text;
  active_since text;
  current_state jsonb;
  store_settings jsonb;
BEGIN
  IF _on IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.dealerships d WHERE d.id = _store AND d.org_id = _org
  ) THEN
    RAISE EXCEPTION 'Store not found in this group.';
  END IF;

  INSERT INTO public.messaging_settings (org_id) VALUES (_org) ON CONFLICT (org_id) DO NOTHING;
  SELECT COALESCE(m.automations, '{}'::jsonb) INTO current_state
  FROM public.messaging_settings m WHERE m.org_id = _org FOR UPDATE;
  store_settings := current_state #> '{aiScreening,stores}';
  IF jsonb_typeof(store_settings) IS DISTINCT FROM 'object' THEN
    store_settings := '{}'::jsonb;
  END IF;

  IF _on THEN
    IF store_settings -> store_key -> 'on' = 'true'::jsonb THEN
      active_since := store_settings -> store_key ->> 'since';
      IF active_since IS NOT NULL AND active_since !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' THEN
        active_since := NULL;
      END IF;
    END IF;
    active_since := coalesce(active_since, to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    store_settings := jsonb_set(store_settings, ARRAY[store_key], jsonb_build_object('on', true, 'since', active_since), true);
  ELSE
    store_settings := store_settings - store_key;
  END IF;

  UPDATE public.messaging_settings
  SET automations = jsonb_set(current_state, '{aiScreening}', jsonb_build_object('stores', store_settings), true),
      updated_at = clock_timestamp()
  WHERE org_id = _org;
  RETURN active_since;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION public.set_store_ai_screening(uuid, uuid, boolean) OWNER TO postgres;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.set_store_ai_screening(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.set_store_ai_screening(uuid, uuid, boolean) TO service_role;
