CREATE OR REPLACE FUNCTION public.merge_duplicate(_dup uuid, _keep uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare d public.possible_duplicates; k public.applications; o public.applications; uid uuid := auth.uid(); other uuid;
begin
  select * into d from public.possible_duplicates where id = _dup for update;
  if d.id is null then raise exception 'Possible duplicate not found'; end if;
  if not public.can_post_jobs(d.org_id, uid) then raise exception 'Only HR / Recruiters and group admins can merge'; end if;
  if d.status <> 'open' then raise exception 'This possible duplicate was already reviewed'; end if;
  if d.record_a_type <> 'application' or d.record_b_type <> 'application' then
    raise exception 'Only two applicant records can be merged; mark this one as not a duplicate or handle it by hand';
  end if;
  if _keep not in (d.record_a_id, d.record_b_id) then raise exception 'Keep must be one of the two records'; end if;
  other := case when _keep = d.record_a_id then d.record_b_id else d.record_a_id end;
  select * into k from public.applications where id = _keep and org_id = d.org_id for update;
  select * into o from public.applications where id = other and org_id = d.org_id for update;
  if k.id is null or o.id is null then raise exception 'Both records must be in this group'; end if;
  if k.archived_at is not null or o.archived_at is not null then raise exception 'One of these records was already merged'; end if;
  perform set_config('app.merging', 'on', true);
  update public.application_events set application_id = k.id where application_id = o.id;
  update public.messages set application_id = k.id where application_id = o.id;
  update public.interviews set application_id = k.id where application_id = o.id;
  update public.interview_scorecards set application_id = k.id where application_id = o.id;
  update public.offers set application_id = k.id where application_id = o.id;
  update public.notifications set application_id = k.id where application_id = o.id;
  update public.retention_checkins r set application_id = k.id where r.application_id = o.id
    and not exists (select 1 from public.retention_checkins x where x.application_id = k.id and x.day_mark = r.day_mark);
  update public.referral_bonuses b set applicant_id = k.id where b.applicant_id = o.id
    and not exists (select 1 from public.referral_bonuses x where x.applicant_id = k.id and x.payout_stage = b.payout_stage);
  update public.referral_drawing_entries set applicant_id = k.id where applicant_id = o.id;
  update public.applicant_consents set applicant_id = k.id, store_id = case when store_id is null then null else k.dealership_id end where applicant_id = o.id;
  update public.adverse_actions set applicant_id = k.id, store_id = case when store_id is null then null else k.dealership_id end where applicant_id = o.id;
  update public.interview_recordings set applicant_id = k.id, store_id = k.dealership_id where applicant_id = o.id;
  update public.onboarding_checklists set application_id = k.id where application_id = o.id
    and not exists (select 1 from public.onboarding_checklists x where x.application_id = k.id);
  perform set_config('app.merging', 'off', true);
  update public.applications set
    status = case when o.status = 'do_not_hire' then 'do_not_hire'::application_status else k.status end,
    phone = coalesce(k.phone, o.phone),
    linkedin_url = coalesce(k.linkedin_url, o.linkedin_url),
    resume_path = coalesce(k.resume_path, o.resume_path),
    resume_file_name = case when k.resume_path is null then o.resume_file_name else k.resume_file_name end,
    resume_url = coalesce(k.resume_url, o.resume_url),
    profile = coalesce(nullif(nullif(k.profile, '{}'::jsonb), 'null'::jsonb), o.profile),
    ai_summary = coalesce(nullif(btrim(k.ai_summary), ''), o.ai_summary),
    ai_fit = coalesce(nullif(nullif(k.ai_fit, '{}'::jsonb), 'null'::jsonb), o.ai_fit),
    referrer_id = coalesce(k.referrer_id, o.referrer_id),
    referral_source = coalesce(k.referral_source, o.referral_source),
    referred_by_text = coalesce(k.referred_by_text, o.referred_by_text),
    candidate_id = coalesce(k.candidate_id, o.candidate_id),
    notes = nullif(concat_ws(E'\n\n', k.notes, case when o.notes is not null then 'From merged record: ' || o.notes end), '')
  where id = k.id;
  update public.applications set archived_at = now(), merged_into_id = k.id where id = o.id;
  insert into public.application_events(org_id, application_id, kind, message, actor_id) values
    (d.org_id, k.id, 'merge', 'Merged duplicate record ' || o.full_name || ' (' || coalesce(o.email, '') || ') into this one', uid);
  update public.possible_duplicates set status = 'merged', kept_id = k.id, reviewed_by = uid, reviewed_at = now() where id = d.id;
  update public.possible_duplicates set status = 'merged', kept_id = k.id, reviewed_by = uid, reviewed_at = now()
    where org_id = d.org_id and status = 'open' and id <> d.id
      and ((record_a_type = 'application' and record_a_id = o.id) or (record_b_type = 'application' and record_b_id = o.id));
  return k.id;
end $function$;