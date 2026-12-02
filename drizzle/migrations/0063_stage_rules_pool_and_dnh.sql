UPDATE public.applications SET status = 'screening' WHERE status IN ('other_location','hiring_event');
COMMENT ON TYPE public.application_status IS 'DEPRECATED values: offer-era note retired; other_location and hiring_event retired (moved to screening). interview_complete added.';

CREATE OR REPLACE FUNCTION public.guard_application_stage_rules()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
declare reg uuid;
begin
  if NEW.status = 'do_not_hire' and (TG_OP = 'INSERT' or OLD.status is distinct from 'do_not_hire')
     and auth.uid() is not null
     and not public.can_post_jobs(NEW.org_id, auth.uid()) and not public.is_platform_admin(auth.uid()) then
    raise exception 'Only HR can move someone to Do Not Hire';
  end if;
  if TG_OP = 'UPDATE' and NEW.status in ('rejected','unqualified') and OLD.status is distinct from NEW.status
     and not coalesce(NEW.in_talent_pool, false) then
    select region_id into reg from public.dealerships where id = NEW.dealership_id;
    if reg is not null then
      NEW.in_talent_pool := true;
      NEW.talent_pool_region_id := reg;
      NEW.moved_to_pool_at := now();
      NEW.pool_reason := case when NEW.status = 'rejected' then 'Not Selected/Offer Up' else 'Not Qualified/Bad Fit' end;
      NEW.original_store_id := coalesce(NEW.original_store_id, NEW.dealership_id);
      insert into public.application_events(org_id, application_id, kind, message, actor_id)
        values (NEW.org_id, NEW.id, 'talent_pool', 'Moved to the regional talent pool: ' || NEW.pool_reason, auth.uid());
    end if;
  end if;
  return NEW;
end $$;
REVOKE ALL ON FUNCTION public.guard_application_stage_rules() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS guard_application_stage_rules ON public.applications;
CREATE TRIGGER guard_application_stage_rules BEFORE INSERT OR UPDATE OF status ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_application_stage_rules();