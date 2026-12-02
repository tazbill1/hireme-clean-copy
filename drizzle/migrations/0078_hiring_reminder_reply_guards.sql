DO $$ DECLARE def text; BEGIN
 SELECT pg_get_functiondef('public.build_assistant_nudges(uuid,uuid)'::regprocedure) INTO def;
 def:=replace(def,'WHERE i.status=''scheduled'' AND i.starts_at>now()', 'WHERE i.status=''scheduled'' AND i.interviewer_user_id IS NULL AND i.starts_at>now()'); EXECUTE def;
 SELECT pg_get_functiondef('public.claim_hiring_reminder(uuid,uuid,timestamptz)'::regprocedure) INTO def;
 def:=replace(def,''' Reply STOP REMINDERS to turn these off.''',''' More items, if any, are in Ask. Reply STOP REMINDERS to turn these off.''');
 def:=replace(def,'split_part(m.email,''@'',1)','left(initcap(split_part(m.email,''@'',1)),40)'); EXECUTE def;
END $$;
CREATE OR REPLACE FUNCTION public.guard_reminder_interviewer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF NEW.interviewer_user_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.interviewer_user_id IS DISTINCT FROM OLD.interviewer_user_id) AND (NOT public.is_org_member(NEW.org_id,NEW.interviewer_user_id) OR NOT public.can_access_application(NEW.application_id,NEW.interviewer_user_id)) THEN RAISE EXCEPTION 'Interviewer must have access to this applicant'; END IF; RETURN NEW; END $$;
CREATE TRIGGER guard_reminder_interviewer BEFORE INSERT OR UPDATE OF interviewer_user_id ON public.interviews FOR EACH ROW EXECUTE FUNCTION public.guard_reminder_interviewer();
CREATE OR REPLACE FUNCTION public.guard_reminder_item_scope() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.hiring_reminder_texts r JOIN public.applications a ON a.id=NEW.application_id AND a.org_id=r.org_id WHERE r.id=NEW.reminder_id AND r.org_id=NEW.org_id) OR (NEW.interview_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.interviews i WHERE i.id=NEW.interview_id AND i.org_id=NEW.org_id AND i.application_id=NEW.application_id)) THEN RAISE EXCEPTION 'Reminder must belong to the applicant group and interview'; END IF; RETURN NEW; END $$;
CREATE TRIGGER guard_reminder_item_scope BEFORE INSERT OR UPDATE ON public.hiring_reminder_items FOR EACH ROW EXECUTE FUNCTION public.guard_reminder_item_scope();