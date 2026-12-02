alter table public.jobs

  add column if not exists requirements jsonb not null default '[]'::jsonb;

alter table public.applications

  add column if not exists ai_fit jsonb;
