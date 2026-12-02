DO $migration$
DECLARE definition text;
BEGIN
  SELECT pg_get_functiondef('public.create_onboarding_checklist()'::regprocedure) INTO definition;
  IF position('sd := coalesce(new.start_date, (coalesce(new.hired_at, now()))::date);' in definition) > 0 THEN
    definition := replace(definition, 'sd := coalesce(new.start_date, (coalesce(new.hired_at, now()))::date);', $replacement$sd := coalesce(new.start_date, (coalesce(new.hired_at, now()) AT TIME ZONE coalesce((SELECT z.name FROM public.dealerships d JOIN pg_timezone_names z ON z.name = d.timezone WHERE d.id = new.dealership_id AND d.org_id = new.org_id), 'America/Chicago'))::date);$replacement$);
    EXECUTE definition;
  ELSIF position('pg_timezone_names' in definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected onboarding function; no change applied';
  END IF;
END
$migration$;