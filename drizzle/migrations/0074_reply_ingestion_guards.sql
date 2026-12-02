CREATE OR REPLACE FUNCTION public.save_applicant_inbound(_org uuid,_app uuid,_party text,_channel text,_body text,_source text,_provider_id text,_from text,_to text,_sender text,_subject text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE saved uuid; BEGIN
 IF _party NOT IN ('candidate','manager') OR _channel NOT IN ('sms','email') OR length(_body)>50000 OR length(btrim(_body))=0 THEN RAISE EXCEPTION 'Invalid inbound message'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.applications WHERE id=_app AND org_id=_org) THEN RAISE EXCEPTION 'Applicant unavailable'; END IF;
 IF nullif(_provider_id,'') IS NOT NULL THEN
 PERFORM pg_advisory_xact_lock(hashtextextended(_org::text||_channel||_provider_id,0));
 SELECT id INTO saved FROM public.messages WHERE org_id=_org AND channel=_channel AND direction='in' AND provider_message_id=_provider_id LIMIT 1;
 IF saved IS NOT NULL THEN RETURN NULL; END IF;
 END IF;
 INSERT INTO public.messages(org_id,application_id,party,direction,channel,body,status,purpose,provider_message_id,from_phone,to_phone,from_email,to_email,sender_name,subject) VALUES(_org,_app,_party,'in',_channel,_body,'received',_source,_provider_id,CASE WHEN _channel='sms' THEN _from END,CASE WHEN _channel='sms' THEN _to END,CASE WHEN _channel='email' THEN _from END,CASE WHEN _channel='email' THEN _to END,_sender,_subject) RETURNING id INTO saved;
 RETURN saved;
END $$;
REVOKE ALL ON FUNCTION public.save_applicant_inbound(uuid,uuid,text,text,text,text,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_applicant_inbound(uuid,uuid,text,text,text,text,text,text,text,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.claim_reply_alert(_org uuid,_app uuid,_message uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE saved uuid; BEGIN
 UPDATE public.messages SET reply_alert_claimed_at=now() WHERE id=_message AND org_id=_org AND application_id=_app AND direction='in' AND party='candidate' AND reply_alert_claimed_at IS NULL RETURNING id INTO saved; RETURN saved IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION public.claim_reply_alert(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_reply_alert(uuid,uuid,uuid) TO service_role;