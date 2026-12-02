CREATE OR REPLACE FUNCTION public.guard_assistant_action() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'proposed' OR NEW.execution_started_at IS NOT NULL THEN RAISE EXCEPTION 'Actions must start as proposals'; END IF;
  IF NOT public.can_assistant_action(NEW.org_id,NEW.application_id,NEW.action_type,NEW.details,NEW.requested_by) THEN RAISE EXCEPTION 'You are not allowed to perform this action'; END IF;
  IF NEW.job_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.jobs WHERE id=NEW.job_id AND org_id=NEW.org_id) THEN RAISE EXCEPTION 'Job belongs to another group'; END IF;
 ELSE
  IF ROW(NEW.org_id,NEW.requested_by,NEW.requester_name,NEW.action_type,NEW.application_id,NEW.job_id,NEW.details,NEW.created_at) IS DISTINCT FROM ROW(OLD.org_id,OLD.requested_by,OLD.requester_name,OLD.action_type,OLD.application_id,OLD.job_id,OLD.details,OLD.created_at) THEN RAISE EXCEPTION 'Proposal details cannot change'; END IF;
  IF NOT ((OLD.status='proposed' AND NEW.status IN ('confirmed','cancelled')) OR (OLD.status='confirmed' AND NEW.status IN ('done','failed')) OR (OLD.status=NEW.status AND OLD.status IN ('confirmed','done') AND OLD.execution_started_at IS NULL AND NEW.execution_started_at IS NOT NULL AND NEW.result IS NOT DISTINCT FROM OLD.result) OR (OLD.status='proposed' AND NEW.status='proposed' AND OLD.plan_id IS NULL AND NEW.plan_id IS NOT NULL AND NEW.execution_started_at IS NOT DISTINCT FROM OLD.execution_started_at AND NEW.result IS NOT DISTINCT FROM OLD.result)) THEN RAISE EXCEPTION 'Action cannot run again'; END IF;
 END IF;
 NEW.updated_at:=now(); RETURN NEW;
END $$;