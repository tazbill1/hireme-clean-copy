ALTER TABLE public.messages ADD COLUMN assistant_action_id uuid REFERENCES public.assistant_actions(id);
CREATE INDEX messages_assistant_action ON public.messages(assistant_action_id) WHERE assistant_action_id IS NOT NULL;
CREATE FUNCTION public.guard_assistant_text_delivery() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.assistant_actions; s public.messaging_settings; d public.dealerships; app public.applications; at_time timestamptz; reason text;
BEGIN
 IF NEW.assistant_action_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO a FROM public.assistant_actions WHERE id=NEW.assistant_action_id;
 IF a.id IS NULL OR a.action_type<>'text' OR a.org_id<>NEW.org_id OR a.application_id<>NEW.application_id OR NEW.direction<>'out' OR NEW.party<>'candidate' OR NEW.channel<>'sms' OR NEW.purpose<>'staff_reply' OR NEW.body IS DISTINCT FROM a.details->>'text' THEN RAISE EXCEPTION 'Invalid assistant text scope'; END IF;
 IF TG_OP='UPDATE' AND NEW.assistant_action_id IS DISTINCT FROM OLD.assistant_action_id THEN RAISE EXCEPTION 'Assistant text link is immutable'; END IF;
 IF TG_OP='UPDATE' AND NEW.status='sending' AND OLD.status='queued' THEN
  IF NOT public.can_assistant_action(a.org_id,a.application_id,'text',a.details,a.requested_by) THEN
   UPDATE public.messages SET status='blocked',error='Sender no longer has applicant access' WHERE id=NEW.id; RETURN NULL;
  END IF;
  SELECT * INTO app FROM public.applications WHERE id=a.application_id;
  SELECT * INTO s FROM public.messaging_settings WHERE org_id=a.org_id;
  SELECT * INTO d FROM public.dealerships WHERE id=app.dealership_id AND org_id=a.org_id;
  IF a.details->>'mode'='practice' OR s.mode<>'live' THEN
   UPDATE public.messages SET status='simulated',provider='practice',sent_at=now(),scheduled_for=NULL WHERE id=NEW.id; RETURN NULL;
  END IF;
  reason:=public.bulk_skip_reason(app.id,'sms',false);
  IF reason IS NOT NULL THEN UPDATE public.messages SET status='blocked',error=reason WHERE id=NEW.id; RETURN NULL; END IF;
  at_time:=public.bulk_next_text_time(now(),d.timezone,s.send_start,s.send_end,s.send_days);
  IF at_time IS NULL THEN UPDATE public.messages SET status='blocked',error='No texting days are turned on' WHERE id=NEW.id; RETURN NULL;
  ELSIF at_time>now() THEN UPDATE public.messages SET scheduled_for=at_time WHERE id=NEW.id; RETURN NULL; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_assistant_text_delivery BEFORE INSERT OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_assistant_text_delivery();