ALTER TABLE public.org_members ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.org_invites ADD COLUMN IF NOT EXISTS phone text;