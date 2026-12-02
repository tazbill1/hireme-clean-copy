alter table public.org_invites add column if not exists text_reminders boolean;

alter table public.org_invites add column if not exists ask_by_text boolean not null default false;