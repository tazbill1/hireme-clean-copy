# Ask: do almost anything by typing

## Goal
Store hiring managers (and every other team member) can run their day from Ask the way they'd text someone: get answers and reports, get interview questions, and update applicants with `#update @Name ...`. Ask still only sees and changes the stores each person already has access to.

## What people will be able to do
1. **Answers and reports** (works today, kept): pipelines, who to decide on, interviews, and reports you can download.
2. **"What's my next interview?"**: Ask shows your upcoming interviews with time, applicant and store.
3. **"Give me questions for my interview with Maria"**: Ask writes interview questions tailored to that applicant and job, using the same protected-topic filter as the scorecard. The questions aren't saved.
4. **`#update @Name note`**:
   - Typing `@` opens a short list of applicants you can see, so you pick the right person.
   - Ask turns what you wrote into proposed changes: add a note, move to another stage, record interview feedback or a rating.
   - Before saving, Ask always shows a **confirm card** listing the changes, with Confirm and Cancel buttons. Nothing changes until you tap Confirm.
   - If something is unclear (two people with the same name, "next step" could mean two stages, or there's no interview to attach feedback to), Ask asks you a question first.
   - Stages that mean "No" (Not selected, Does not qualify, Do not hire) keep their extra confirm step, same as on the Applicants page.
5. **Plain requests without #update** ("move Kevin to interviewing") follow the same confirm card.

## What it will not do in this phase
- Send texts or emails, or book interviews for someone.
- Change jobs, settings, team members, offers or paperwork.
- See or change applicants at stores you're not assigned to.

## Who can use it
Everyone on the team, including store hiring managers. What they can change is the same as what they can already change on the Applicants page.

## Technical details
- Extend `askHiringAssistant` (gm-assistant.functions.ts) with tools that *propose* changes and save nothing: `propose_update` returns a structured action list (note / stage / feedback / rating) plus `clarify` questions. Add `next_interviews` and `interview_questions` (reusing tailored-questions.ts).
- New authenticated server function `applyAskActions` (requireSupabaseAuth) runs only confirmed actions using the user's own RLS client: `add_applicant_note`, a status update on `applications` (the existing log_status_change trigger records history), and `save_quick_interview_feedback`. Each action re-checks access via `can_access_application`. No admin client and no new tables or migration.
- `@` mention picker in the Ask box: an RLS-visible applicant search (name, store), and the chosen application id goes with the message so the right person is matched.
- Pure parsing and validation (`#update` detection, allowed stage keys, rejection-type confirm flag) in `src/lib/ask-actions.ts`, with vitest tests.
- Ask nav visibility: confirm `canSeeNav` lets all roles see Ask; widen it if it doesn't.
- Add a rule to src/lib/AGENTS.md: Ask writes only after the user confirms, and uses the user's own RLS access.
