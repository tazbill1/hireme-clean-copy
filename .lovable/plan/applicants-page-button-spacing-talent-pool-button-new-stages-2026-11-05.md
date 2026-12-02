# Applicants page: button spacing, Talent pool button, new stages

## 1. Add candidate button (desktop and tablet)
- Phone layout stays exactly as it is today.
- On tablet and desktop, move "Add candidate" out of the title row and onto the same row as the search bar (right side), so it no longer crowds the header area.
- Check at phone, tablet (about 1000px wide) and desktop widths.

## 2. Talent pool becomes a button
- Remove "Talent pool" from the quick filter chips.
- Add a "Talent pool" button near the top of the page that opens the existing Talent pool page.
- Only shown to people who can already see the Talent pool page.

## 3. New stage list (in this order)
1. Not Contacted
2. Contacted
3. Interview Scheduled
4. Interview Complete (new)
5. Offer Pending
6. Hired
7. Not Selected/Offer Up
8. Not Qualified/Bad Fit
9. Do Not Hire

Removed stages: "Consider for Another Location or Position" and "Contacted for Hiring Event". Anyone currently in either is moved to **Contacted** (nothing is deleted, history is kept).

Rules:
- Moving someone to **Not Selected/Offer Up** or **Not Qualified/Bad Fit** automatically puts them in their region's talent pool (still asks a person to confirm first, as today).
- Only HR (group admins/HR/recruiters, platform admins) can move someone to **Do Not Hire**. Others won't see that option, and the database also refuses it.
- No texts or emails are sent because of these changes.

## Technical details
- Keep existing database stage keys so every trigger, text rule and report keeps working; relabel in `src/lib/jobs.ts`:
  new=Not Contacted, screening=Contacted, interview=Interview Scheduled, offer=Offer Pending, hired, rejected=Not Selected/Offer Up, unqualified=Not Qualified/Bad Fit, do_not_hire.
- Migration: add enum value `interview_complete`; backfill `other_location`/`hiring_event` rows to `screening` and comment those values DEPRECATED; trigger on `applications` that (a) blocks `do_not_hire` unless `can_post_jobs`/platform admin, (b) sets talent-pool fields on move to `rejected`/`unqualified` reusing the existing pool logic.
- Treat `interview_complete` like `interview` in closed/active checks, funnel, reports, applicant-facing copy and AI stage rules; update tests in `applicant-funnel` and stage helpers.
- Update AGENTS.md stage rule and memory.
