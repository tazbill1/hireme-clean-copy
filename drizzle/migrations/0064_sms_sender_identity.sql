ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS sender_name text;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS sender_user_id uuid;
COMMENT ON COLUMN public.messages.sender_name IS 'Sender display name captured when an SMS is recorded; AI and human replies remain distinct.';
COMMENT ON COLUMN public.messages.sender_user_id IS 'Authenticated staff sender UUID, not a role or authorization source.';