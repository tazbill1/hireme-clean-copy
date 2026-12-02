ALTER TABLE public.sms_service_outbox ADD COLUMN IF NOT EXISTS is_staff_intro boolean NOT NULL DEFAULT false;
ALTER TABLE public.sms_service_outbox ADD COLUMN IF NOT EXISTS delivery_label text;
ALTER TABLE public.sms_service_outbox ADD COLUMN IF NOT EXISTS sent_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS sms_staff_intro_once_per_person_mode ON public.sms_service_outbox(org_id,user_id,mode) WHERE is_staff_intro;
COMMENT ON COLUMN public.sms_service_outbox.is_staff_intro IS 'Permanent org/user introduction audit; changing phone or recreating membership never resets it. Demo audit does not consume the one Live introduction.';
CREATE OR REPLACE FUNCTION public.queue_staff_penny_intro() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.messaging_settings; st public.dealerships; dest text;
BEGIN
 IF NOT NEW.sms_phone_verified OR NOT NEW.ask_by_text_enabled THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.sms_phone_verified,NEW.ask_by_text_enabled,NEW.sms_verification_mode,NEW.sms_verified_phone) IS NOT DISTINCT FROM ROW(OLD.sms_phone_verified,OLD.ask_by_text_enabled,OLD.sms_verification_mode,OLD.sms_verified_phone) THEN RETURN NEW; END IF;
 END IF;
 SELECT * INTO s FROM public.messaging_settings WHERE org_id=NEW.org_id;
 IF s.org_id IS NULL OR (s.mode='live' AND NEW.sms_verification_mode IS DISTINCT FROM 'live') THEN RETURN NEW; END IF;
 dest:=public.bulk_phone(NEW.phone);
 IF dest IS NULL OR dest IS DISTINCT FROM public.bulk_phone(NEW.sms_verified_phone) OR EXISTS(SELECT 1 FROM public.sms_opt_outs WHERE org_id=NEW.org_id AND public.bulk_phone(phone)=dest) THEN RETURN NEW; END IF;
 SELECT d.* INTO st FROM public.dealerships d WHERE d.org_id=NEW.org_id AND public.bulk_phone(d.sms_number) IS NOT NULL AND public.can_access_store(NEW.org_id,d.id,NEW.user_id)
 ORDER BY (d.id=(SELECT o.store_id FROM public.sms_service_outbox o WHERE o.org_id=NEW.org_id AND o.user_id=NEW.user_id AND o.purpose='staff_verification' AND o.to_phone=dest AND o.mode=s.mode AND o.status IN ('sent','simulated') ORDER BY o.created_at DESC LIMIT 1)) DESC NULLS LAST,d.id LIMIT 1;
 IF st.id IS NULL THEN RETURN NEW; END IF;
 INSERT INTO public.sms_service_outbox(org_id,user_id,store_id,to_phone,body,purpose,mode,is_staff_intro,status,delivery_label,sent_at)
 VALUES(NEW.org_id,NEW.user_id,st.id,dest,'Hi, I''m Penny, the hireme AI assistant. You can text me hiring questions and tasks at this number. Reply STOP to opt out.','staff_ask',s.mode,true,CASE WHEN s.mode='live' THEN 'queued' ELSE 'simulated' END,CASE WHEN s.mode='live' THEN NULL ELSE 'Sent (demo)' END,CASE WHEN s.mode='live' THEN NULL ELSE now() END)
 ON CONFLICT(org_id,user_id,mode) WHERE is_staff_intro DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.queue_staff_penny_intro() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.queue_staff_penny_intro() TO service_role;
CREATE TRIGGER queue_staff_penny_intro AFTER INSERT OR UPDATE OF sms_phone_verified,ask_by_text_enabled,sms_verification_mode,sms_verified_phone ON public.org_members FOR EACH ROW EXECUTE FUNCTION public.queue_staff_penny_intro();