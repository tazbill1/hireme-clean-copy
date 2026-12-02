# Texting choices on team invites: database update

Apply this **before** merging the invite-texting pull request.

## Prompt to paste into Lovable

> Please run this migration exactly as written, then confirm that `org_invites` now has the columns
> `text_reminders` and `ask_by_text`. Don't change any app code.

```sql
-- Texting choices HR picks when inviting someone; applied when they accept.
-- null = use the role's default (hiring managers get reminder texts, others don't).
alter table public.org_invites add column if not exists text_reminders boolean;
-- Turn on "Ask Penny by text" as soon as they verify their phone.
alter table public.org_invites add column if not exists ask_by_text boolean not null default false;
```
