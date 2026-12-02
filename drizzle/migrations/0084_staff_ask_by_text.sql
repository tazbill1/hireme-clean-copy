ALTER TABLE public.org_members ADD COLUMN sms_phone_verified boolean NOT NULL DEFAULT false, ADD COLUMN sms_verified_at timestamptz, ADD COLUMN ask_by_text_enabled boolean NOT NULL DEFAULT false, ADD COLUMN sms_verified_phone text, ADD COLUMN sms_verification_mode text;
ALTER TABLE public.assistant_actions ADD COLUMN request_channel text NOT NULL DEFAULT 'app', ADD COLUMN expires_at timestamptz;
CREATE TABLE public.sms_staff_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL REFERENCES public.organizations(id),user_id uuid NOT NULL,inbound_text text NOT NULL,penny_reply text, pending_action uuid REFERENCES public.assistant_actions(id), provider_id text,created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.sms_staff_sessions TO authenticated; GRANT ALL ON public.sms_staff_sessions TO service_role;
ALTER TABLE public.sms_staff_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_staff_sessions ON public.sms_staff_sessions FOR SELECT TO authenticated USING(user_id=auth.uid() AND public.is_org_member(org_id,auth.uid()));
CREATE UNIQUE INDEX sms_staff_provider_dedupe ON public.sms_staff_sessions(org_id,provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX sms_staff_recent ON public.sms_staff_sessions(org_id,user_id,created_at DESC);
CREATE TABLE public.sms_staff_challenges(org_id uuid NOT NULL REFERENCES public.organizations(id),user_id uuid NOT NULL,phone text NOT NULL,code_hash text NOT NULL,mode text NOT NULL,expires_at timestamptz NOT NULL,attempts integer NOT NULL DEFAULT 0,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(org_id,user_id));
GRANT ALL ON public.sms_staff_challenges TO service_role;
ALTER TABLE public.sms_staff_challenges ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.sms_staff_usage(org_id uuid NOT NULL REFERENCES public.organizations(id),user_id uuid NOT NULL,day date NOT NULL,total integer NOT NULL DEFAULT 0,PRIMARY KEY(org_id,user_id,day));
GRANT ALL ON public.sms_staff_usage TO service_role; ALTER TABLE public.sms_staff_usage ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.sms_unknown_replies(org_id uuid NOT NULL REFERENCES public.organizations(id),phone text NOT NULL,last_reply_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(org_id,phone));
GRANT ALL ON public.sms_unknown_replies TO service_role; ALTER TABLE public.sms_unknown_replies ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.sms_service_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL REFERENCES public.organizations(id),user_id uuid,store_id uuid NOT NULL REFERENCES public.dealerships(id),to_phone text NOT NULL,body text NOT NULL,purpose text NOT NULL CHECK(purpose IN ('staff_ask','staff_verification','unknown_reply')),mode text NOT NULL,status text NOT NULL DEFAULT 'queued',provider_id text,error text,created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.sms_service_outbox TO authenticated; GRANT ALL ON public.sms_service_outbox TO service_role;
ALTER TABLE public.sms_service_outbox ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_sms_service_history ON public.sms_service_outbox FOR SELECT TO authenticated USING(user_id=auth.uid() AND public.is_org_member(org_id,auth.uid()) AND purpose='staff_ask');
CREATE FUNCTION public.guard_staff_sms_profile() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
 IF TG_OP='INSERT' THEN NEW.sms_phone_verified:=false; NEW.ask_by_text_enabled:=false; NEW.sms_verified_at:=NULL; NEW.sms_verified_phone:=NULL; NEW.sms_verification_mode:=NULL;
 ELSE
 IF NEW.phone IS DISTINCT FROM OLD.phone THEN NEW.sms_phone_verified:=false;NEW.ask_by_text_enabled:=false;NEW.sms_verified_at:=NULL;NEW.sms_verified_phone:=NULL;NEW.sms_verification_mode:=NULL;
 ELSIF ROW(NEW.sms_phone_verified,NEW.sms_verified_at,NEW.ask_by_text_enabled,NEW.sms_verified_phone,NEW.sms_verification_mode) IS DISTINCT FROM ROW(OLD.sms_phone_verified,OLD.sms_verified_at,OLD.ask_by_text_enabled,OLD.sms_verified_phone,OLD.sms_verification_mode) AND current_user NOT IN ('postgres','service_role','supabase_admin') THEN RAISE EXCEPTION 'Use verified phone settings'; END IF;
 END IF; RETURN NEW; END $$;
CREATE TRIGGER staff_sms_profile_guard BEFORE INSERT OR UPDATE ON public.org_members FOR EACH ROW EXECUTE FUNCTION public.guard_staff_sms_profile();
CREATE FUNCTION public.staff_sms_eligible(_org uuid,_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT EXISTS(SELECT 1 FROM public.org_members m JOIN public.messaging_settings s ON s.org_id=m.org_id WHERE m.org_id=_org AND m.user_id=_uid AND m.sms_phone_verified AND m.ask_by_text_enabled AND public.norm_phone(m.phone)=public.norm_phone(m.sms_verified_phone) AND (s.mode='practice' OR m.sms_verification_mode='live') AND NOT EXISTS(SELECT 1 FROM public.sms_opt_outs o WHERE o.org_id=_org AND o.phone=m.sms_verified_phone)) $$;
REVOKE ALL ON FUNCTION public.staff_sms_eligible(uuid,uuid) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.staff_sms_eligible(uuid,uuid) TO service_role;
CREATE FUNCTION public.claim_staff_sms(_org uuid,_uid uuid,_provider text,_body text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE n integer; sid uuid; d date:= (now() AT TIME ZONE 'America/Chicago')::date; BEGIN
 IF NOT public.staff_sms_eligible(_org,_uid) THEN RAISE EXCEPTION 'Staff texting is not enabled'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_org::text||_uid::text,0));
 IF _provider IS NOT NULL AND EXISTS(SELECT 1 FROM public.sms_staff_sessions WHERE org_id=_org AND provider_id=_provider) THEN RETURN NULL; END IF;
 INSERT INTO public.sms_staff_usage(org_id,user_id,day,total) VALUES(_org,_uid,d,1) ON CONFLICT(org_id,user_id,day) DO UPDATE SET total=sms_staff_usage.total+1 WHERE sms_staff_usage.total<50 RETURNING total INTO n;
 INSERT INTO public.sms_staff_sessions(org_id,user_id,inbound_text,provider_id,penny_reply) VALUES(_org,_uid,left(_body,1600),_provider,CASE WHEN n IS NULL THEN 'You have reached 50 Ask texts today. Please use Ask in the app.' END) RETURNING id INTO sid; RETURN sid; END $$;
REVOKE ALL ON FUNCTION public.claim_staff_sms(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.claim_staff_sms(uuid,uuid,text,text) TO service_role;
CREATE FUNCTION public.claim_unknown_sms(_org uuid,_phone text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE p text; BEGIN
 IF EXISTS(SELECT 1 FROM public.sms_opt_outs WHERE org_id=_org AND phone=_phone) THEN RETURN false; END IF;
 INSERT INTO public.sms_unknown_replies(org_id,phone) VALUES(_org,_phone) ON CONFLICT(org_id,phone) DO UPDATE SET last_reply_at=now() WHERE sms_unknown_replies.last_reply_at<=now()-interval '24 hours' RETURNING phone INTO p; RETURN p IS NOT NULL; END $$;
REVOKE ALL ON FUNCTION public.claim_unknown_sms(uuid,text) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.claim_unknown_sms(uuid,text) TO service_role;
CREATE FUNCTION public.staff_sms_data(_org uuid,_uid uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF NOT public.staff_sms_eligible(_org,_uid) THEN RAISE EXCEPTION 'Staff texting is not enabled'; END IF;
 RETURN jsonb_build_object('applicants',(SELECT coalesce(jsonb_agg(x),'[]'::jsonb) FROM (SELECT a.id,a.full_name,a.status,a.rating,a.created_at,a.job_id,a.dealership_id,j.title AS job,s.name AS store FROM public.applications a JOIN public.jobs j ON j.id=a.job_id JOIN public.dealerships s ON s.id=a.dealership_id WHERE a.org_id=_org AND a.archived_at IS NULL AND a.merged_into_id IS NULL AND public.can_access_application(a.id,_uid) ORDER BY a.created_at DESC LIMIT 5000) x),'interviews',(SELECT coalesce(jsonb_agg(x),'[]'::jsonb) FROM (SELECT i.id,i.application_id,i.starts_at,i.status FROM public.interviews i WHERE i.org_id=_org AND public.can_access_application(i.application_id,_uid) ORDER BY i.starts_at DESC LIMIT 1000) x)); END $$;
REVOKE ALL ON FUNCTION public.staff_sms_data(uuid,uuid) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.staff_sms_data(uuid,uuid) TO service_role;
CREATE FUNCTION public.propose_staff_sms_action(_org uuid,_uid uuid,_app uuid,_details jsonb,_name text) RETURNS public.assistant_actions LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE a public.assistant_actions; ap public.applications; BEGIN
 IF NOT public.staff_sms_eligible(_org,_uid) OR NOT public.can_assistant_action(_org,_app,_details->>'kind',_details,_uid) OR _details->>'kind' NOT IN ('stage','text','note','interview','rating') THEN RAISE EXCEPTION 'Your role does not allow this action'; END IF;
 SELECT * INTO ap FROM public.applications WHERE id=_app AND org_id=_org;
 INSERT INTO public.assistant_actions(org_id,requested_by,requester_name,action_type,application_id,job_id,details,request_channel,expires_at) VALUES(_org,_uid,_name||' (by text)',_details->>'kind',_app,ap.job_id,_details||jsonb_build_object('from',ap.status,'previousRating',ap.rating), 'sms',now()+interval '15 minutes') RETURNING * INTO a; RETURN a; END $$;
REVOKE ALL ON FUNCTION public.propose_staff_sms_action(uuid,uuid,uuid,jsonb,text) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.propose_staff_sms_action(uuid,uuid,uuid,jsonb,text) TO service_role;
CREATE FUNCTION public.confirm_staff_sms_action(_org uuid,_uid uuid,_id uuid,_cancel boolean) RETURNS public.assistant_actions LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE a public.assistant_actions; oldclaims text:=current_setting('request.jwt.claims',true); BEGIN
 IF NOT public.staff_sms_eligible(_org,_uid) THEN RAISE EXCEPTION 'Staff texting is not enabled'; END IF;
 SELECT * INTO a FROM public.assistant_actions WHERE id=_id AND org_id=_org AND requested_by=_uid AND request_channel='sms' FOR UPDATE;
 IF a.id IS NULL THEN RAISE EXCEPTION 'No pending action'; END IF;
 IF a.status='proposed' AND (a.expires_at IS NULL OR a.expires_at<=now()) THEN UPDATE public.assistant_actions SET status='cancelled',cancelled_at=now() WHERE id=a.id RETURNING * INTO a; RETURN a; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',_uid,'role','authenticated')::text,true);
 SELECT * INTO a FROM public.confirm_assistant_action(_org,_id,_cancel,true);
 PERFORM set_config('request.jwt.claims',coalesce(oldclaims,''),true); RETURN a;
 EXCEPTION WHEN OTHERS THEN PERFORM set_config('request.jwt.claims',coalesce(oldclaims,''),true); RAISE; END $$;
REVOKE ALL ON FUNCTION public.confirm_staff_sms_action(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.confirm_staff_sms_action(uuid,uuid,uuid,boolean) TO service_role;
CREATE FUNCTION public.start_staff_sms_verification(_org uuid,_uid uuid,_phone text,_hash text,_mode text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.org_members WHERE org_id=_org AND user_id=_uid AND public.norm_phone(phone)=public.norm_phone(_phone)) OR NOT EXISTS(SELECT 1 FROM public.messaging_settings WHERE org_id=_org AND mode=_mode) THEN RAISE EXCEPTION 'Phone or mode changed'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_org::text||_uid::text,0));
 IF EXISTS(SELECT 1 FROM public.sms_staff_challenges WHERE org_id=_org AND user_id=_uid AND created_at>now()-interval '1 minute') OR (SELECT count(*) FROM public.sms_service_outbox WHERE org_id=_org AND user_id=_uid AND purpose='staff_verification' AND created_at>now()-interval '24 hours')>=5 THEN RAISE EXCEPTION 'Please wait before requesting another code'; END IF;
 INSERT INTO public.sms_staff_challenges(org_id,user_id,phone,code_hash,mode,expires_at) VALUES(_org,_uid,_phone,_hash,_mode,now()+interval '10 minutes') ON CONFLICT(org_id,user_id) DO UPDATE SET phone=_phone,code_hash=_hash,mode=_mode,expires_at=now()+interval '10 minutes',attempts=0,created_at=now(); END $$;
REVOKE ALL ON FUNCTION public.start_staff_sms_verification(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.start_staff_sms_verification(uuid,uuid,text,text,text) TO service_role;
CREATE FUNCTION public.finish_staff_sms_verification(_org uuid,_uid uuid,_hash text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE c public.sms_staff_challenges; BEGIN
 SELECT * INTO c FROM public.sms_staff_challenges WHERE org_id=_org AND user_id=_uid FOR UPDATE;
 IF c.user_id IS NULL OR c.attempts>=5 OR c.expires_at<=now() THEN RETURN false; END IF;
 UPDATE public.sms_staff_challenges SET attempts=attempts+1 WHERE org_id=_org AND user_id=_uid;
 IF c.code_hash<>_hash OR NOT EXISTS(SELECT 1 FROM public.org_members WHERE org_id=_org AND user_id=_uid AND public.norm_phone(phone)=public.norm_phone(c.phone)) OR NOT EXISTS(SELECT 1 FROM public.messaging_settings WHERE org_id=_org AND mode=c.mode) THEN RETURN false; END IF;
 UPDATE public.org_members SET sms_phone_verified=true,sms_verified_phone=c.phone,sms_verified_at=now(),sms_verification_mode=c.mode WHERE org_id=_org AND user_id=_uid;
 UPDATE public.sms_staff_challenges SET expires_at=now() WHERE org_id=_org AND user_id=_uid; RETURN true; END $$;
REVOKE ALL ON FUNCTION public.finish_staff_sms_verification(uuid,uuid,text) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.finish_staff_sms_verification(uuid,uuid,text) TO service_role;