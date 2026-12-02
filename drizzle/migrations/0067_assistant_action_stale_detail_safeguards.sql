DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_functiondef('public.confirm_assistant_action(uuid,uuid,boolean,boolean)'::regprocedure) INTO definition;
 definition:=replace(definition,'to_jsonb(ap.rating) IS DISTINCT FROM a.details->''previousRating''','coalesce(to_jsonb(ap.rating),''null''::jsonb) IS DISTINCT FROM a.details->''previousRating''');
 definition:=replace(definition,'UPDATE public.assistant_actions SET status=''confirmed'',confirmed_at=now() WHERE id=a.id RETURNING * INTO a;', 'IF a.action_type=''interview'' AND (SELECT email_mode FROM public.messaging_settings WHERE org_id=_org) IS DISTINCT FROM a.details->>''emailMode'' THEN RAISE EXCEPTION ''Email mode changed. Ask for a new proposal''; END IF;
 UPDATE public.assistant_actions SET status=''confirmed'',confirmed_at=now() WHERE id=a.id RETURNING * INTO a;');
 definition:=replace(definition,'SELECT * INTO st FROM public.dealerships WHERE id=ap.dealership_id AND org_id=_org;', 'PERFORM pg_advisory_xact_lock(hashtextextended(ap.dealership_id::text, 17));
 SELECT * INTO st FROM public.dealerships WHERE id=ap.dealership_id AND org_id=_org;');
 EXECUTE definition;
END $$;