CREATE TABLE public.assistant_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES public.organizations(id),
 requested_by uuid NOT NULL,
 original_request text NOT NULL,
 status text NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','running','done','partly done','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 approved_at timestamptz, started_at timestamptz, finished_at timestamptz, cancelled_at timestamptz
);
GRANT SELECT ON public.assistant_plans TO authenticated;
GRANT ALL ON public.assistant_plans TO service_role;
ALTER TABLE public.assistant_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own assistant plans" ON public.assistant_plans FOR SELECT TO authenticated USING(requested_by=auth.uid() AND public.is_org_member(org_id,auth.uid()));
ALTER TABLE public.assistant_actions ADD COLUMN plan_id uuid REFERENCES public.assistant_plans(id);
ALTER TABLE public.assistant_actions ADD COLUMN plan_position integer;
CREATE UNIQUE INDEX assistant_plan_positions ON public.assistant_actions(plan_id,plan_position) WHERE plan_id IS NOT NULL;
CREATE INDEX assistant_plans_owner ON public.assistant_plans(org_id,requested_by,created_at DESC);

CREATE FUNCTION public.guard_assistant_plan_link() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.assistant_plans;
BEGIN
 IF TG_OP='UPDATE' AND OLD.plan_id IS NOT NULL AND ROW(NEW.plan_id,NEW.plan_position) IS DISTINCT FROM ROW(OLD.plan_id,OLD.plan_position) THEN RAISE EXCEPTION 'Plan links cannot change'; END IF;
 IF NEW.plan_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO p FROM public.assistant_plans WHERE id=NEW.plan_id;
 IF p.id IS NULL OR p.org_id<>NEW.org_id OR p.requested_by<>NEW.requested_by OR NEW.plan_position IS NULL OR NEW.plan_position NOT BETWEEN 1 AND 25 OR NEW.action_type NOT IN ('note','stage','text','interview','rating') THEN RAISE EXCEPTION 'Invalid plan step'; END IF;
 IF TG_OP='UPDATE' AND OLD.plan_id IS NULL AND (OLD.status<>'proposed' OR p.status<>'proposed') THEN RAISE EXCEPTION 'Only proposals may enter a plan'; END IF;
 IF TG_OP='UPDATE' AND OLD.status='proposed' AND NEW.status='confirmed' THEN
  IF p.status NOT IN ('approved','running') THEN RAISE EXCEPTION 'Approve the plan first'; END IF;
  IF EXISTS(SELECT 1 FROM public.assistant_actions WHERE plan_id=p.id AND plan_position<NEW.plan_position AND status NOT IN ('done','failed','cancelled')) THEN RAISE EXCEPTION 'Finish the earlier plan steps first'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_assistant_plan_links BEFORE INSERT OR UPDATE ON public.assistant_actions FOR EACH ROW EXECUTE FUNCTION public.guard_assistant_plan_link();

CREATE FUNCTION public.create_assistant_plan(_org uuid,_request text,_ids uuid[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p uuid; n integer;
BEGIN
 IF NOT public.is_org_member(_org,auth.uid()) THEN RAISE EXCEPTION 'You do not have access to this group'; END IF;
 n:=cardinality(_ids);
 IF n IS NULL OR n<2 OR n>25 THEN RAISE EXCEPTION 'A plan supports 2 to 25 steps. Narrow your request to 25 steps or fewer'; END IF;
 IF length(btrim(_request))=0 OR length(_request)>6000 THEN RAISE EXCEPTION 'Enter the original request'; END IF;
 PERFORM 1 FROM public.assistant_actions WHERE id=ANY(_ids) ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.assistant_actions WHERE id=ANY(_ids) AND org_id=_org AND requested_by=auth.uid() AND status='proposed' AND plan_id IS NULL AND action_type IN ('note','stage','text','interview','rating') AND public.can_assistant_action(org_id,application_id,action_type,details,auth.uid()))<>n THEN RAISE EXCEPTION 'One or more steps are unavailable or not allowed'; END IF;
 INSERT INTO public.assistant_plans(org_id,requested_by,original_request) VALUES(_org,auth.uid(),_request) RETURNING id INTO p;
 UPDATE public.assistant_actions a SET plan_id=p,plan_position=u.pos FROM unnest(_ids) WITH ORDINALITY u(id,pos) WHERE a.id=u.id;
 RETURN p;
END $$;

CREATE FUNCTION public.approve_assistant_plan(_org uuid,_plan uuid,_selected uuid[],_cancel boolean DEFAULT false,_confirm_rejection boolean DEFAULT false) RETURNS public.assistant_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.assistant_plans;
BEGIN
 SELECT * INTO p FROM public.assistant_plans WHERE id=_plan AND org_id=_org AND requested_by=auth.uid() FOR UPDATE;
 IF p.id IS NULL OR NOT public.is_org_member(_org,auth.uid()) THEN RAISE EXCEPTION 'Plan not found'; END IF;
 IF p.status<>'proposed' THEN RETURN p; END IF;
 IF NOT _cancel THEN
  IF coalesce(cardinality(_selected),0)=0 OR cardinality(_selected)>25 OR (SELECT count(*) FROM public.assistant_actions WHERE plan_id=p.id AND id=ANY(_selected) AND status='proposed')<>cardinality(_selected) THEN RAISE EXCEPTION 'Select the steps to approve'; END IF;
  IF EXISTS(SELECT 1 FROM public.assistant_actions WHERE plan_id=p.id AND id=ANY(_selected) AND NOT public.can_assistant_action(org_id,application_id,action_type,details,auth.uid())) THEN RAISE EXCEPTION 'Your role no longer allows a selected step'; END IF;
  IF NOT _confirm_rejection AND EXISTS(SELECT 1 FROM public.assistant_actions WHERE plan_id=p.id AND id=ANY(_selected) AND action_type='stage' AND details->>'to' IN ('rejected','unqualified','do_not_hire')) THEN RAISE EXCEPTION 'Please confirm the No decision first'; END IF;
 END IF;
 UPDATE public.assistant_actions SET status='cancelled',cancelled_at=now() WHERE plan_id=p.id AND status='proposed' AND (_cancel OR NOT(id=ANY(_selected)));
 UPDATE public.assistant_plans SET status=CASE WHEN _cancel THEN 'cancelled' ELSE 'approved' END,approved_at=CASE WHEN NOT _cancel THEN now() END,cancelled_at=CASE WHEN _cancel THEN now() END,updated_at=now() WHERE id=p.id RETURNING * INTO p;
 RETURN p;
END $$;

CREATE FUNCTION public.run_assistant_plan_step(_org uuid,_plan uuid,_action uuid,_confirm_rejection boolean DEFAULT false) RETURNS public.assistant_actions LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.assistant_plans; a public.assistant_actions; failure text;
BEGIN
 SELECT * INTO p FROM public.assistant_plans WHERE id=_plan AND org_id=_org AND requested_by=auth.uid() FOR UPDATE;
 IF p.id IS NULL OR NOT public.is_org_member(_org,auth.uid()) OR p.status NOT IN ('approved','running','done','partly done') THEN RAISE EXCEPTION 'Approve your plan before running it'; END IF;
 SELECT * INTO a FROM public.assistant_actions WHERE id=_action AND plan_id=p.id AND org_id=_org AND requested_by=auth.uid() FOR UPDATE;
 IF a.id IS NULL THEN RAISE EXCEPTION 'Step not found'; END IF;
 IF a.status IN ('done','failed','cancelled') THEN RETURN a; END IF;
 IF EXISTS(SELECT 1 FROM public.assistant_actions WHERE plan_id=p.id AND plan_position<a.plan_position AND status NOT IN ('done','failed','cancelled')) THEN RAISE EXCEPTION 'Finish the earlier plan steps first'; END IF;
 UPDATE public.assistant_plans SET status='running',started_at=coalesce(started_at,now()),updated_at=now() WHERE id=p.id;
 BEGIN
  SELECT * INTO a FROM public.confirm_assistant_action(_org,a.id,false,_confirm_rejection);
 EXCEPTION WHEN OTHERS THEN
  failure:=SQLERRM;
  UPDATE public.assistant_actions SET status='confirmed',confirmed_at=now() WHERE id=a.id AND status='proposed';
  UPDATE public.assistant_actions SET status='failed',failed_at=now(),result=jsonb_build_object('message',failure) WHERE id=a.id AND status='confirmed' RETURNING * INTO a;
 END;
 RETURN a;
END $$;

CREATE FUNCTION public.refresh_assistant_plan(_org uuid,_plan uuid) RETURNS public.assistant_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.assistant_plans;
BEGIN
 SELECT * INTO p FROM public.assistant_plans WHERE id=_plan AND org_id=_org AND requested_by=auth.uid() FOR UPDATE;
 IF p.id IS NULL OR NOT public.is_org_member(_org,auth.uid()) THEN RAISE EXCEPTION 'Plan not found'; END IF;
 IF p.status IN ('approved','running') AND NOT EXISTS(SELECT 1 FROM public.assistant_actions WHERE plan_id=p.id AND status NOT IN ('done','failed','cancelled')) THEN
  UPDATE public.assistant_plans SET status=CASE WHEN EXISTS(SELECT 1 FROM public.assistant_actions WHERE plan_id=p.id AND status='failed') THEN 'partly done' ELSE 'done' END,finished_at=now(),updated_at=now() WHERE id=p.id RETURNING * INTO p;
 END IF;
 RETURN p;
END $$;
REVOKE ALL ON FUNCTION public.create_assistant_plan(uuid,text,uuid[]),public.approve_assistant_plan(uuid,uuid,uuid[],boolean,boolean),public.run_assistant_plan_step(uuid,uuid,uuid,boolean),public.refresh_assistant_plan(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_assistant_plan(uuid,text,uuid[]),public.approve_assistant_plan(uuid,uuid,uuid[],boolean,boolean),public.run_assistant_plan_step(uuid,uuid,uuid,boolean),public.refresh_assistant_plan(uuid,uuid) TO authenticated;