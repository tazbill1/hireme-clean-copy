# AI must-haves and fit ranking: database update

Paste into Lovable before building on it.

> Please run this migration exactly as written, then confirm that `jobs.requirements` and `applications.ai_fit` exist. Don't change any app code.

```sql
-- Must-haves a manager sets on a job that the AI checks against each resume
-- (for example "Forklift certification"). A list of { id, text }.
alter table public.jobs
  add column if not exists requirements jsonb not null default '[]'::jsonb;

-- The AI's fit check for one applicant against their job: score 0-100, each
-- must-have as meets / not met / unsure, strengths, gaps, what to confirm in the
-- interview, and when it was checked. Advice only: nothing reads it to change stages.
alter table public.applications
  add column if not exists ai_fit jsonb;
```

Existing row-level security on `jobs` and `applications` already covers both columns.
