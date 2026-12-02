# hireme by WerkandMe — handoff notes for Claude Code

Read this first, every session. Architecture rules are in @AGENTS.md (keep it, Lovable adds to it).
The current build status is in @roadmap.md.

## Who you're working with
- **Staff Member**, COO of WerkandMe (Go Blue Technology LLC). Not an engineer: a "vibe coder" who
  merges pull requests on GitHub and pastes database changes into Lovable.
- Talk in plain language. Give exact text to paste and exact buttons to click, numbered and short.
  No jargon dumps; say what changed for the user, not which files.
- He decides quickly. When a choice is genuinely his (scope, wording, vendor), ask one question;
  otherwise pick the sensible default and say what you picked.

## What hireme is
Mobile-first, text-message-driven hiring (ATS) for car-dealer groups: careers site + Indeed/Google
feed, 60-second apply, knockout questions, AI texting assistant per store, manager "reply 1/2"
decisions, self-scheduled interviews, offer letters and new-hire paperwork (BoldSign), analytics,
30/60/90 retention. Pilot client: a dealer group with 4 regions and one recruiter. Live at
**https://workwithwerk.com** (Lovable project `9eab5cb5-c3d5-4c9d-8495-a22c19607d90`, repo
`tazbill1/remix-of-dealer-talent-harbor`, branch `main` syncs to Lovable both ways).

## How work gets done (follow this exactly)
1. Pull `main`, make a branch (`feature/...` or `fix/...`).
2. Build. Install deps with `npm install --package-lock=false --legacy-peer-deps`.
3. Before every PR, all three must pass:
   - `npx tsc --noEmit -p .`
   - `npm test` (vitest; add tests for new rules/helpers; pure logic goes in `src/lib/*.ts`)
   - `npm run build` (also regenerates `src/routeTree.gen.ts` for new routes)
4. Open a PR with `gh`, written in plain language (what the user gets, then "Before merging:" steps).
   Staff Member merges. Don't push straight to `main` and never force-push or rewrite pushed history.
5. After he merges, `git pull` and check what Lovable changed (it commits as gpt-engineer-app[bot]).

### Database changes: migration FIRST, code SECOND (learned the hard way)
- Lovable Cloud owns the database. You can't run SQL; Staff Member pastes it into Lovable.
- Write the SQL in `docs/<feature>-update.md` and give Staff Member this, *before* building on it:
  > Please run this migration exactly as written, then confirm <what to check>. Don't change any app code.
  > ```sql ... ```
- Use `if not exists` / `drop ... if exists` so it's safe to run twice.
- Wait for "done". Then `git pull`: Lovable adds `drizzle/migrations/00NN_*.sql` and regenerates
  `src/integrations/supabase/types.ts`. **Build on Lovable's types. Don't hand-add new columns to
  types.ts** — when both sides add them you get duplicate identifiers (it happened 3 times).
- If Lovable syncs types before the migration runs, it *removes* columns your code needs. Check
  `git log -- src/integrations/supabase/types.ts` after any Lovable commit.
- Secrets (server-only tables like `store_calendars`): enable RLS with no policies and
  `revoke all ... from anon, authenticated`.

### Lovable's own edits
Lovable sometimes builds its own version of a feature (it re-did BoldSign; it over-built email).
Review its diffs before relying on them; keep what's better, fix bugs, don't fight it.

## Safety rules
- Never type passwords, API keys or tokens anywhere. Staff Member adds secrets himself in Lovable.
- Twilio is the **WerkandMe** account, never aKillion.
- **ABC Dealer Group texting is LIVE** (Staff Member approved ABC only). Any queued text can reach a real phone.
  Email stays in Practice unless Staff Member says otherwise. Test sends need Staff Member's explicit permission.
- All texts go through `queueText`, all emails through `queueEmail` (consent, STOP, hours, unsubscribe).
  Manager texts must carry "hireme by WerkandMe"; first candidate text must have "Reply STOP".
- Reply codes, STOP handling, compliance sentences and applicant page designs stay hard-coded on
  purpose; don't propose turning them into settings.
- Confirm with Staff Member before purchases, sending messages to real people, publishing, or anything irreversible.

### Demo data (ABC Dealer Group, org `200d55e0-bd51-48d5-8717-f6af356fc75f`, slug `abc-motors`)
- Real people: Staff Member (555-0101), Staff Member (555-0102), maybe Staff Member, plus Applicant A and
  Applicant B. Never touch them, "sam smith", QA fixtures ("Test AI Notice" in LG is permanent),
  or applicants with interviews scheduled.
- New fake people get a unique 555 number (e.g. `(555) 214-0189`; a 555 exchange after a real area
  code like `212-555-0141` also counts) and an `@example.com` email.
- Data refreshes: close/move/hire/add with normal timeline events, Penny paused on every touched
  applicant, then verify message and outbox counts didn't change.

## Where things live
| Area | Files |
| --- | --- |
| Automatic texts (wording, on/off, timing) + assistant settings | `src/lib/automations.ts`, `src/routes/_authenticated/automations.tsx`, `src/components/assistant-settings.tsx` (stored in `messaging_settings.automations`) |
| AI texting assistant | `src/lib/assistant.server.ts` (open slots, hand-off, pause via `applications.ai_paused_at` / `needs_attention`), take-over actions `src/lib/takeover.functions.ts` |
| Scheduled workflows | `src/lib/workflows/{rules.ts,run.server.ts,replies.server.ts}`, cron at `/api/public/cron/*` |
| Texting / email outbox | `src/lib/messaging/outbox.server.ts`, `src/lib/email/*` |
| Self-scheduling | `src/lib/booking.ts` (time-zone math, slots), `src/lib/booking.functions.ts`, page `src/routes/book.$token.tsx`; store hours on `dealerships.interview_hours/minutes` |
| Calendars | subscribe feed `src/lib/calendar-feed*.ts` + `/api/public/calendar/$token`; busy times from people's iCal links `src/lib/busy-calendar*.ts`, `src/lib/member-calendars.functions.ts` (table `store_calendars`, server-only) |
| Offers & documents (BoldSign) | `src/lib/esign/boldsign.server.ts`, `src/lib/offers*.ts`, `src/lib/documents.functions.ts`, signing links `/api/public/offer/$token`, `/api/public/docs/$token`, webhook `/api/public/boldsign/webhook` |
| Team, invites, access | `src/lib/invites.ts`, `src/lib/team.functions.ts`, `src/routes/_authenticated/team.tsx` |
| Knockout questions | `src/lib/questions.ts`, `src/components/job-questions.tsx` |
| Job share links / QR | `src/lib/share.ts`, `src/components/job-share.tsx` |
| Public site / apply | `src/routes/c.$orgSlug.*`, `src/routes/careers*`, `src/lib/public.functions.ts` |
| Status rules (HR's "when X, move to Y") | `src/lib/status-rules.ts` (matching), `status-rules.server.ts` (cron), `status-rules.functions.ts`, page `src/routes/_authenticated/status-rules.tsx` (stored in `messaging_settings.automations.statusRules`) |
| Applicant routing (who screens first, hand-offs, open-pool days, "wants a person" alerts) | `src/lib/routing.ts` (rules, tested), `routing.server.ts` (apply alert, hand-off, cron), `routing.functions.ts`, page `src/components/settings/routing.tsx` (stored in `messaging_settings.automations.routing`) |
| Stage names (per group rename/hide) | `src/lib/stages.ts` (pure, tested; `applyStageSettings` runs in `_authenticated/route.tsx`), section on Applicant routing (stored in `automations.stages`); timeline history always uses `DEFAULT_STATUS_LABEL` |
| Status-rule nudges ("interview done, no decision in 3 days → remind manager / alert HR") | `action` on each rule in `src/lib/status-rules.ts`; sent once per stage visit via `rule_reminder:<ruleId>` timeline events in `status-rules.server.ts` |
| Departments + HR approval for offers/hires | `src/lib/approvals.ts` (rules, tested), `approvals.functions.ts`, `src/components/approval-card.tsx`, Team page departments (`org_members.divisions`), setting on Applicant routing (`automations.approvals`), DB guards in migration 0087 |
| Background checks (manual tracking) | `src/lib/background-check.ts`, `src/components/background-check-panel.tsx` (columns `applications.background_check_*`) |
| Interview kits + scorecards | `src/lib/interview-kits.ts` (pure, tested), page `src/routes/_authenticated/interview-kits.tsx`, scorecard on each interview `src/components/interview-scorecard.tsx` (tables `interview_kits`, `interview_scorecards`, `jobs.interview_kit_id`) |
| Tailored interview questions (AI, per applicant, not saved) | `src/lib/tailored-questions.ts` (prompt + protected-topic filter, tested), `src/lib/tailored-questions.functions.ts`, shown in the scorecard dialog |
| Resume reading (AI, every applicant) + tags/filters | `src/lib/resume-profile.ts` (schema, prompt, merge, tags; pure, tested), `src/lib/resume-read.server.ts` (read + save, cron catch-up), `readMyResume` in `public.functions.ts`, `readApplicantResumeNow` in `assistant.functions.ts`, `src/components/resume-insights.tsx`; saved in `applications.profile.resume` (no schema change) |
| AI must-haves + fit ranking | `src/lib/ai-fit.ts` (must-haves, prompt, saved shape, staleness, Best-fit sort; pure, tested), `src/lib/ai-fit.server.ts` (check one applicant, cron catch-up), `checkApplicantFitNow` in `assistant.functions.ts`, `src/components/job-requirements.tsx`, `src/components/fit-card.tsx` (columns `jobs.requirements`, `applications.ai_fit`, migration 0091); group settings `src/components/settings/fit-scoring.tsx` + `src/lib/fit-scoring.functions.ts` (stored in `automations.fitScoring`) |
| Interview notes summary (AI, on demand, not saved) | `src/lib/interview-notes.ts` (which notes, prompt; pure, tested), `src/lib/interview-notes.functions.ts`, `src/components/interview-notes-summary.tsx` (in the Interviews box) |
| Store-local dates ("today", due dates, reports) | `src/lib/store-dates.ts` (`dayKey`, America/Chicago fallback; used by Applicants, Calendar, Dashboard, Analytics/CSV, Reports/PDFs, Ask, onboarding, retention, referrals) |
| Per-store AI screening switch (default OFF) | fit scoring gated per store server-side; only verified Required criteria score, each missing Nice-to-have = -5 on finalFit; see `docs/ai-screening-update.md` (optional DB policy not yet applied) |
| Conversations (watch/steer Penny) | `/conversations` page, `src/lib/conversation-flags.ts`, migration 0090; HR/recruiters/admins only |
| Ask (web + by text) | `src/lib/assistant*.ts`, markdown parser rules in `src/lib/AGENTS.md`; Turn into report + quick reports; Ask by text in `src/lib/staff-sms.server.ts` (`find_top_candidates` ranks by finalFit) |
| Thank-you / welcome videos | `src/lib/store-videos.ts`, public page `/v/$token` |
| Marketing homepage + lead form | `src/routes/index.tsx`, `src/components/home-sections.tsx`, `src/components/demo-lead-form.tsx`, `src/lib/demo-lead.functions.ts` (emails staff, nothing stored) |
| Signed links (offers, docs, booking) | `src/lib/offers-token.server.ts` (`kind|id`-scoped HMAC tokens) |

## Open items (see roadmap.md)
- Live texting (waiting on Twilio). Background checks (partner TBD; client asked for it).
- Interview intelligence (recording/transcripts/AI scorecards), video library.
- One-click Microsoft/Google calendar sign-in (link-based busy times work today).
- Separate Twilio brand per client before their go-live. Bulk email via Resend/SES later.
- Real carrier delivery for Ask-by-text and manager reminders is untested (Demo only so far).
- Spanish: Penny replies in Spanish when applicants write in Spanish; fixed texts stay English
  (an application language-preference box was discussed and parked).
- 11 older `*.database.test.ts` files fail on fixture mismatches; run `bunx vitest run --exclude '**/*.database.test.ts'`.
- Lovable also commits directly to `main`; latest merged PR is #61 (per-store AI screening switch).
