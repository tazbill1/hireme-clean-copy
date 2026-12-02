# Referrals page: simpler, store-based, measured

A referral is simply an applicant whose source is Employee Referral. The page becomes one clean top-to-bottom flow that fits a phone with no sideways scrolling and no paging buttons.

## Page order (top to bottom)

1. **Top bar**
   - Left: **Bonus Program** button.
   - Right (thumb side): **+ Add Referral** button.
2. **Store referral link and QR code**
   - Pick a store, then **Copy link** and **Show QR code** (printable, downloadable).
   - Store managers only see their own stores.
3. **Search every applicant ever**
   - Type a name, phone or email; shows possible matches across all sources, all stores, past referrals and archived records the person is allowed to see.
   - Each match shows name, store, source, stage and date; tap opens the applicant profile.
4. **Filters**: Store and Division dropdowns, both default to All. They drive everything below.
5. **Referred applicants list**: cards (name, store, job or "General Application", referring employee, stage, date). Tap opens the profile. One list, no Previous/Next.
6. **Results**
   - **Stores leaderboard**: referrals, hires and closing % per store, best first.
   - **All sources compared**: for every source (Referral, Indeed, careers site, events, walk-in, etc.) show leads, hires, closing % (hires / leads) and cost per hire.

Removed from this page: quarterly drawing (also removed from settings and the automatic monthly entries; past records kept, just hidden), the employee directory with paging, and the long bonus table (moves to Bonus Program).

## + Add Referral pop-up
Same as the existing Add Candidate form, with three differences:
- Job list includes **General Application**.
- Source is fixed to **Employee Referral** (not changeable).
- **Referring employee** is required (replaces Source detail). Typing suggests employees already on file for that store; a new name is accepted and saved so they get credit next time.

## Public store referral form (no login)
The store link/QR opens a short, branded form in the group's careers look:
- Applicant: name, phone, email, job (or General Application), optional resume.
- **"Who referred you?"** required, with type-ahead of that store's employees (names only, nothing private shown).
- Saves as a New applicant at that store with source Employee Referral and the referring employee attached, so bonuses track automatically when hired.
- Existing personal employee links and QR codes keep working.

## Bonus Program page (button at top)
Read-only for everyone who can see referrals; editing stays only in Settings for admins/HR.
- The program as set up: bonus amounts by job type, when it pays (days after start), eligibility rules.
- **Bonuses due** (for payroll): who to pay, how much, for which hire, due date; overdue in red. HR can mark Paid / Void.
- Upcoming bonuses (hired, not yet due) and paid history.
- Payroll/HR already get due alerts; these stay as they are.

## Cost per hire
- **Referrals**: total bonuses paid or owed / referral hires.
- **Other sources**: admins enter **monthly spend per source** (e.g. Indeed, $1,200 in October). Cost per hire = spend in the period / hires from that source. Sources with no spend entered show "—".
- Spend entry lives in Settings (admins only), with a small "Add spend" link from the results for admins.

## Technical details
- New table `source_spend` (org_id, source, month, amount, created_by), with grants, RLS: read for referral viewers, write only for `can_post_jobs`. Migration first, code second.
- Turn off drawing: set `referral_settings.drawing_enabled` false via settings UI removal and stop drawing entries in `referrals.server.ts`; tables left in place and marked deprecated.
- Public form: new server function in `public.functions.ts` keyed by `dealerships.referral_signup_token`; validates, creates or finds the referrer by normalized name within the store, inserts the application with `source='referral'`, `referrer_id`. Employee name suggestions via a safe public lookup returning names only, rate-limited.
- Add Referral reuses `add-candidate-dialog.tsx` with a referral mode prop; General Application uses the existing per-store general job anchor.
- Search reuses RLS-visible applicant reads, including archived and merged records, matching normalized name/phone/email.
- Source metrics math as pure tested helpers in `src/lib/source-metrics.ts` (closing %, cost per hire incl. no-spend and zero-hire cases).
- New route for Bonus Program under `_authenticated`; remove `DrawingList` usage and the directory pagination.
