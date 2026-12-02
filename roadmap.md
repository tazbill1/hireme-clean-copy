# WerkandMe Hiring roadmap

## Ask crash, optional scoring and remaining store dates
- [x] Reproduced markdown shared-regex recursive cursor reset hanging even on **Top picks**; independent cursors, length/depth bounds and memoized replies prevent the loop. Actual signed-in question answered in 6.41 seconds; phone formatted list/links answered in 5.91–7.90 seconds, applicant link opened, no page errors.
- [x] Explicitly exclude optional items from every baseline score area and reward; optional-only areas omitted/renormalized; new optional-check fingerprint refreshes old checks through the existing process. Temporary unsaved live AI examples with/without optional ASE both scored 100 baseline, displayed 100/95; Required and Unsure unchanged.
- [x] Store-local dashboard/reports/PDFs/Ask web+SMS/onboarding/retention/referral due alerts and document sent dates; saved check-in due dates override recalculation. Only necessary migration changes future onboarding hire-day conversion (validated store zone/org, Chicago fallback); existing paid/sent/closed/due records unchanged.
- [x] 135 focused tests passed; preview build OK; signed-in desktop/390px formatted Ask, store New today link, Reports custom filters and real PDF download verified. No test records, messages, settings changes or publishing; checklist/retention saves and SMS delivery not exercised to preserve records.

## Store-local dates and New today
- [x] Exclude archived applicants from New today only; preserve other dashboard totals.
- [x] Use each record's store day (America/Chicago fallback) for Analytics/CSV, Conversations date filters, departure dates and Reschedule eligibility.
- [x] 64 focused tests passed; signed-in ABC New today 0 matches Applicants 0, all 80 exported applicant dates match scoped saved store clocks, dated Conversations All stores/selected store and existing departure/Reschedule controls verified read-only. Desktop/390px checked with no page errors; existing Analytics table overflow left unchanged to preserve scope. No records, messages, database changes or publishing; departure/rescheduling saves intentionally not exercised.

## Text consent, fit scoring, resume uploads and merges
- [x] Apply fill-empty duplicate merge and scoped resume-upload format migrations first.
- [x] Enforce current-application texting consent at queue and delivery, including Demo/repeats; preserve explicit START and STOP.
- [x] Show every required-item cap, even AI score 35; prompts exclude optional items from baseline deductions and finalFit alone subtracts 5 each.
- [x] Save manual resumes with explicit consent default off; real QA PNG saved, reopened, read and fit-checked in ABC without messaging; QA applicant archived/paused.
- [x] Bound automatic resume failures to three, including missing files; preserve manual Read again and successful reads.
- [x] Enforce all seven public resume formats with server validation; real HEIC decoded to JPEG for AI only, originals stay private. Desktop/390px verified; 79 focused checks and 4 isolated merge checks passed; 764 non-database regressions passed. Full-suite older database tests fail pooled-session temporary-fixture setup; no unrelated app changes, messages or publishing.

## Thank-you video for every applicant
- [x] Enabled ABC's existing group thank-you video and verified the saved switch; Welcome video and messaging modes untouched.
- [x] Added immediate event/referral/contact success-screen playback; job submissions already open the status thank-you screen. Existing welcome SMS uses a stable video-page link, not an expiring storage URL.
- [x] Desktop/390px actual video playback verified; 14 focused video/welcome tests passed, including group isolation and missing consent. No ABC messages created during this work; no publishing or live application/test send. The full workflow file still has its pre-existing manager-summary privacy-fixture failure, outside this change.
- [x] Final browser pass: job/referral/event/contact forms reached video confirmations at 1280px and 390px using intercepted preview-only POST responses; event status and contact job-list links also worked. No overflow or browser errors; the app has one configured theme. All ABC messages since work began: zero. Live form saving/delivery intentionally not exercised.

## One-time staff Penny introduction
- [x] Added org/user-deduplicated introduction after verified Ask-by-text activation; Demo records Sent (demo) without consuming the Live introduction. No existing members backfilled or settings changed.
- [x] Existing staff outbox rechecks STOP, current phone/verification, store access and introduction-only texting window. 62 focused checks passed using temporary rolled-back fixtures and mocked delivery; no real texts/emails or publishing. Physical carrier delivery remains untested.

## Uploaded Phase 2 safeguards
- [x] Applied department-scoped applicant policies, HR approval insert/update guards and protected approval evidence; preserved confirmed-interviewer checks and added recruiter holds to reminder creation/delivery.
- [x] 14 isolated database safeguards and 24 existing routing/nudge checks passed; database definitions verified and build OK. No applicant/settings changes, messages or publishing. No screens added; department restrictions and HR approvals remain unset unless configured separately.

## Group admins as job hiring managers
- [x] Database-first same-org admin eligibility and scoped contact options; dropdown lists admins after assigned managers without changing invite/edit permissions.
- [x] 37 focused checks passed: same-org admin eligibility/cross-org denial, dropdown ordering, reminder opt-in and screening-summary phone. Signed-in desktop/360px saved/read back Dallas Sales Consultant assigned to staff@example.com, preserving +1555010001. Reminder preview generated against temporary ABC copies/current saved nudges and rolled back, no queue/provider calls. ABC left Demo/email Practice; no real sends/publishing. Two older workflow tests still fail existing privacy-filter expectations (invalid fixture link/store address); untouched outside scope. Latest build OK.

## My profile mobile number
- [x] Added authenticated own-org/user US phone save without widening Team RLS; unchanged numbers preserve verification, changed numbers use existing reset trigger. 38 focused tests passed, including temporary-database reset; signed-in desktop/360/390 add/save/reload and invalid-number checks passed. Own ABC profile restored to its original empty phone; no verification code, texts, emails or publishing. Build OK.

## Ask Penny by text
- [x] Database-first verified org-scoped staff numbers, private conversation audit, expiry/confirmation, daily limits and unknown-number cooldown; 0084/0085 applied.
- [x] Personal verification/toggle, priority-safe routing, permission-scoped SMS-safe Ask tools and privacy-safe durable service outbox. Demo verification cannot authorize Live; plans require in-app approval.
- [x] ABC Demo: Staff Member verified/enabled; Dallas count 4; Jordan stage proposal then YES completed with by-text attribution and original Interview stage restored. Unknown reply simulated once; applicant interview-time answer contained no PII and was blocked by existing STOP. Desktop/360px settings and Notes/history loaded; 44 focused tests plus 6 temporary-database tests passed; latest build OK. No real deliveries/publishing; ABC Demo/email Practice unchanged.
- [ ] Real carrier verification/Live SMS remains untested, intentionally blocked until Staff Member authorizes Live testing; Demo verification is not real proof of number ownership.

## Hiring-manager reminder texts
- [x] Full ABC-only reminder QA: one fake scoped manager, closed QA job, six archived applicants/cancelled interviews; four types in one simulated digest, daily cap/window/Sunday holds, Hire/Maybe/Pass, self-assignment, HR-only, unchanged stages/no applicant texts, STOP opt-out and Inbox/timeline desktop/360px verified. Fixed reply audit outcome ambiguity in 0083; 29 focused tests passed. Nudge dates verified in QA manager rows; that manager's date-label browser check remains unverified (no account session). Staff Member's Dallas account has role dealer_manager and reminders default off, so dry report before restoration predicted no reminder; next eligible clock Friday Nov 13 at 8 AM Central. ABC restored Live/email Practice; no real deliveries/publishing, temporary manager access removed, QA audit retained.
- [x] Database-first owner preferences, org-scoped daily reminder/reply audit, safe numbered reply codes and access/window guards.
- [x] Existing outbox/workflow integration, profile setting, nudge delivery date and Inbox/timeline history. Existing five-minute clock, daily claims; digest stays below provider text limit, extra items remain in Ask.
- [x] 44 focused checks passed in isolated runs: daily cap, all nudge thresholds, STOP REMINDERS, feedback/assignment/HR-only replies, Demo outbox and delivery rechecks. Signed-in profile saves/reloads/restores desktop/360px; QA simulated history displayed, applicant archived. ABC Demo/email Practice unchanged; no provider send or publishing. Actual carrier reply/Live delivery untested. Fixed digest identifier, HR alert fields and scoped history timestamp during testing.

## Ask voice
- [x] ABC-only full voice QA: simulated recognition/utterance capture against actual signed-in Ask; desktop Stop and 360px natural-end created note/action and two-step plan, cancelled without execution. Listening, interim text, default-off/remembered speaker, summary-only speech, denial recovery, unsupported mic hiding, typed Ask/nudges and Inbox passed; 32 focused tests passed. QA Voice Avery/Blake archived with zero messages/completed actions; ABC restored Live/email Practice. No product bugs found or code changes, no delivery/publishing. Real mic/audio and physical iPhone Safari/Chrome remain manual checks; browser recognition may use its own remote speech service, but hireme stores no audio.
- [x] Browser voice auto-sends recognized text through normal Ask; optional per-user spoken replies, summary-only proposals and no automatic approval/audio storage. 24 focused tests pass; signed-in desktop/360/390 recognition adapters exercised live Ask responses, stop/natural-end, denied-mic typing and Insights remembered speaker preference without approval or delivery. Latest build OK. Physical-device microphone recognition/audio playback remain unverified; no publishing or messaging/settings changes.

## Recruiter reply Inbox
- [x] Full ABC-only QA: new Full Auto/Human/Pay applicants; Inbox counts rose and cleared desktop/360px, Penny auto-replied, takeover/HUMAN/pay produced assigned-recipient alerts and three simulated recruiter texts, outbound Practice email appeared in Messages/timeline. Job flag opened editor desktop/mobile using closed QA job (removed afterward); Ask nudges and cancelled action/plan cards checked. Fixed unsafe guessed recruiter defaults; six temporary-fixture rules cover job identity/phone, store HR fallback, unmatched/missing no-guess. 57 focused tests passed across isolated runs; build OK. Conversation QA applicants archived, unused default fixture and QA jobs removed; all seven outbound rows simulated, no real delivery/publishing. ABC restored Live/email Practice. Real inbound email still blocked; store-HR fallback verified only in temporary fixtures because ABC has no configured store HR contact.
- [x] Database first: recruiter defaults/backfill, access validation, inbound owner/read timestamps, owner-only loaded-message read RPC, scoped Inbox and service-only provider dedupe/alert claims.
- [x] SMS saves before Penny, takeover/HUMAN/pay/handoff recruiter alerts through queueText, delivery-time assignment/access recheck, Inbox/badge, assigned recruiter display, email content timeline and missing job contact editor links.
- [ ] Real inbound email blocked pending Staff Member's receiving mailbox/service choice; managed sending has no reply webhook. No receiving provider or email setting activated. Synthetic email history/read checks are not real inbound-email verification.
- [x] ABC new QA Riley: actual Demo pay reply saved and recruiter in-app alert read back; Inbox/read clearing desktop/360px, synthetic email inbound/outbound history and full timeline passed. QA archived; no real delivery/publishing. 31 focused guards/regressions initially passed, 27 including added alert queue/window tests passed afterward. Assigned test account has no phone, so recruiter SMS checked with mocks only. Live restoration verified separately.

## Proactive Ask suggestions
- [x] ABC-only QA: five backdated QA Nudge applicants at ZZ Test Store triggered all five types. Desktop/360px and Insights verified three-card limit, proposal-only text plans/notes, cancellation, snooze/reload/expiry, dismissal/reload/changed-situation renewal and count badge. No messages or notes created; QA applicants archived and interviews cancelled. Existing pipeline triggers observed read-only. Role safeguards passed isolated tests (no other account browser session). Fixed only pooled temporary permission-helper name collisions in nudge tests; 19 nudge/permission tests plus 23 action-guard tests passed. ABC restored Live/email Practice; no publishing.
- [x] Added private org/user nudges, all five threshold checks, snooze/dismiss fingerprints and daily SQL reconciliation at 13:00 UTC; on-open rechecks share scoped permission helpers.
- [x] Shared Ask/Insights cards show up to three suggestions and new-count badge; Do it creates only existing text or interview follow-up-note proposals/plans, never guessed staff assignments or feedback.
- [x] 27 focused tests passed (including actual SQL boundaries, permission filtering, stable dismissal and snooze expiry). Signed-in desktop/360px Ask and panel verified; proposal cancelled without execution, choices survived reload and badge showed four. No messages sent, no mode changes or publishing.

## Multi-step Ask plans
- [x] ABC-only UI QA on new QA Plan Avery/Blake/Casey: three-applicant Demo text plan (Blake unchecked; two simulated texts), cancel desktop/mobile, three-stage changes/restoration, progress/final counts, stale-stage failure followed by successful note, 26-step refusal without card, Penny timelines and 360px controls passed. Single interview booked/read back, cancelled, applicant restored. 44 focused tests passed. ABC restored Live/email Practice; no real texts/emails, no showcase/protected changes or publishing. No plan bug found; interview invite correctly flagged missing unambiguous staff recipient (no Team changes).
- [x] Added owner/org-scoped plans and guarded ordered action links before screens; five existing actions only, 25-step cap, saved approval and immutable links.
- [x] Shared Ask/Insights plan cards support selection, sequential progress, skipped steps and clear outcomes; existing permission/outbox/timeline paths retained.
- [x] 84 focused tests passed, including database owner/order/cancel/partial-failure guards and texting windows. Desktop approved a QA note with rating unchecked; note and Penny timeline read back. Insights 360/390 and header panel cancellation passed without overflow/errors. No plan messages created, settings changed or publishing. Actual live multi-recipient delivery not tested.

## Confirmed Ask actions
- [x] ABC-only desktop/360px retest on new QA Ask – Morgan Demo: stage restored to New, simulated texts, notes, stars, cancel, ambiguity and Penny timeline passed. Permission refusal passed in isolation (no account impersonation). ABC restored Live/email Practice; no real delivery or publishing. Fixed stale texting test expectation: manager summary already fires immediately, so scheduled runner correctly sends zero duplicates. 39 focused tests passed.
- [x] Add org/user-scoped assistant_actions audit and guarded confirmation lifecycle before screen changes.
- [x] Extend shared Ask cards with stage, text, note, interview scheduling and applicant rating; preserve existing feedback and permission checks.
- [x] Verify confirmation/cancellation, permission and duplicate safeguards, timeline attribution and desktop/360px/390px. Demo text was correctly blocked for missing consent; no real delivery or publishing. Applicant choice requires explicit selection for ambiguous matches.

## Ask clear chat
- [x] Confirmed header control clears shared in-memory Ask history and drafts, ignoring late replies; no database changes.
- [x] Signed-in desktop and 360px/390px panel and Insights Ask: cancel preserves chat, confirm restores prompts, new questions start fresh; header control stays separate from save bars. Nine tests pass, including late-reply rejection. No publishing or messages.

## Approved SMS QA corrections
- [x] Preserve sender identity; prioritize assigned contacts without changing access.
- [x] Full SMS timeline, handoff acknowledgment, reliable verified manager approval, immediate STOP status, mobile wrapping, server Demo-only practice guard.
- [x] Retested only QA Test – Jordan Pike 2 in ABC Demo: Staff Member-only alert, labeled staff/manager replies, saved Interview stage, 9 AM Dallas booking, pause/hand-back, immediate STOP and full timeline verified at 360px. Live/missing-mode practice refusal verified with regression tests without changing ABC mode. No real messages or publishing; ABC remains Demo/email Practice. Existing interviewer-email assignment gap remains flagged; Live delivery is not tested.

## Mobile recruiting events
- [x] Mobile list tiles and simple create/edit with general applications.
- [x] Group-branded event landing pages, unique downloadable QR links and session-deduplicated visit tracking; traffic reads require all covered stores, applicant reads retain RLS scope.
- [x] Created labeled LG QA event, submitted one example.com general applicant, read back event count and opened profile; no messages created. ABC branding, attributed job links, inactive link and 360/393/1280 layouts verified. 18 targeted tests pass; preview build OK. Test event/applicant retained; no publishing. Visits begin with this update, not historical scans.

## Ask session and voice input
- [x] Reset conversation/drafts on login session changes and sign-out; ignore token refresh and late replies from previous sessions.
- [x] Speak/Stop dictates an editable draft; typing and unsupported-browser fallback retained. Eleven targeted tests pass; signed-in 393px and desktop controls, mocked dictation/Stop/draft, and real local sign-out/restored sign-in verified with no page errors; build OK. Actual device microphone recognition remains unverified. No applicant changes, messages or publishing.

## Booking-link approval guard
- [x] Confirmed and blocked staff booking-link texts for unapproved or closed applicants before token generation/queueing; existing RLS, stage decisions and public approval remain unchanged.
- [x] 28 booking/texting tests pass; signed-in fake New applicant click shows approval guidance without sending; build OK. Approved delivery tested only with mocks, no real messages or publishing.

## Texting lifecycle correction
- [x] Staff replies persist takeover before queueing; AI rechecks ownership after generation and outbox blocks queued automation at delivery. Only explicit hand-back resumes candidate AI.
- [x] Permission-first screening/progress and verified-facts pitch precede manager summary with profile link; manager yes/1 approves scheduling; AI books only approved real slots and shares candidate/manager confirmations with public booking. AI cannot hire/reject/offer. No settings or records changed.
- [x] 68 targeted tests pass, including isolated full sequence and takeover/queued-message regressions; signed-in Applicants loads without page errors; latest build OK. No live messages or publishing.
- [ ] Actual live SMS/AI/provider sequence awaits Staff Member's approval for owned test phone delivery. Personal Google/Outlook calendar insertion awaits per-user connection; existing hireme calendar and subscription feeds remain supported. ABC has no saved employer facts, so its pitch defers benefits/details to staff rather than inventing them.

## Scalable referrals
- [x] Database first applied/verified: group signup switch (ABC ON, LG OFF), 13 store tokens, indexes, service-only duplicate-safe signup and durable limit, HR-only 250-row import batches, RLS directory pages 50 employees; assigned managers may edit only accessible stores.
- [x] Public /refer/join/$token returns personal link/QR; Referrals has store signup link/printable QR, HR CSV preview/sample/import and compact search/store/department/sort list with Copy/QR/Edit. Bonus tiers/rules moved exclusively to Settings > Employee referral bonus; existing data unchanged.
- [x] 41 targeted tests pass, including 1,200-row CSV preview; desktop/360/390 actual signup/reuse, search/store/sort/department, edits, duplicate CSV, QR/sample downloads, print sheet and Settings verified. One CSV employee imported; one signup employee created. Existing Bill Jones code displayed and stored on one fake QA applicant; later submits intercepted and preserved QR attribution. The early test unexpectedly saved that fake applicant and generated one simulated confirmation plus one blocked SMS (no delivery); records retained. Build OK, not published.
- [ ] Manager-account browser QA awaits another user's approved session; source/RLS inspected but no real manager browser verification. Large real 1,000+ directory/import load not exercised against production data; pure 1,200-row preview tested. Shared store tokens intentionally provide unverified instant signup/duplicate link recovery; use staff-only distribution. Published signup URLs will not work until app changes are published.

## Store missing details
- [x] Specific red warnings use existing required fields; above three show first two plus remainder and tap-open full list. Ten tests pass; signed-in desktop/360/390 verified in both groups, including read-only mocked overflow list; build OK.
- [x] Filled only empty manager phones on ABC Houston/Katy/Sugar Land and empty manager names/phones on LG Mercedes Dundee/Subaru Columbus/VW Easton. Existing values and optional contacts untouched; all store warnings cleared. Both groups remain email/text practice; no sends or publishing.

## Mobile sticky save bars
- [x] Global mobile rule hides Ask whenever a marked sticky save bar is present; both existing bars and Ask respect bottom safe-area spacing. Save controls stay fixed-size while Unsaved changes can wrap.
- [x] Automatic texts and Status rules tested at 360px/390px: dirty Save enabled, unobstructed hit-test, no bar overflow; Discard restores unchanged settings and Ask returns off save-bar pages. No settings saved or publishing; build OK.

## End-to-end notes/interviews/feedback QA
- [x] Admin desktop/360/390: notes saved/cleared/listed, store/status filters worked, feedback Saved/reloaded and one timeline summary verified. Real Demo reschedule updated the same interview and was restored; no real messages.
- [ ] Store-manager browser checks blocked: minting a different user's session requires unavailable approval. Permission tests pass for assigned/unassigned managers and actual ABC account; its existing assignments include Arlington AND Dallas region, so Dallas-region access is expected and unchanged.
- [x] Fixed only two 360px overflows: Reschedule date picker and applicant Interview tab Schedule row now stack on phones. Retested all widths with no overflow; no runtime errors or publishing. Nine labeled QA notes retained on fake Alicia plus existing QA feedback; interview original time restored.

## Quick interview feedback
- [x] Extended scorecards first with independent quick-feedback fields, authenticated author/store-scoped save and one atomically maintained timeline summary; existing kit scores/submission preserved.
- [x] Added mobile star/check/recommendation/notes autosave form and summaries on Interviews and applicant panel, with Saved, retry errors and pending-save close protection.
- [x] Nineteen targeted tests pass (including role/store/cross-org permission checks); signed-in 360px/390px save and reload plus panel/timeline verified. One labeled QA feedback remains on fake Alicia Freeman; duplicate QA timeline entries removed. No messaging or publishing.

## Interviews layout cleanup
- [x] Compact mobile cards, collapsed store/status filters and Today/Upcoming/Past sections; desktop aligned candidate, time/status and actions. Existing query date range and Reschedule/calendar actions preserved.
- [x] Signed-in checks at 360px, 390px and desktop show no horizontal overflow; Filters and Reschedule dialog work, no data saved or publishing.

## Applicant note clarity
- [x] Existing notes saved to applications.notes (15 nonempty before change), not timeline; authenticated read/update and event insert grants/policies confirmed. Existing roles/store scope unchanged.
- [x] add_applicant_note is security invoker and atomically appends original notes plus a dated authored event; immediate saved list and timeline cache, Note saved, cleared draft and retained failed drafts. Prior notes retained with unknown author/time labeled.
- [x] Eleven tests pass including every staff role and unassigned/cross-org denials. Signed-in Marcus Delgado QA note saved, shown immediately, and reloaded successfully; one clearly labeled QA note retained on fake applicant. No messages, other applicants or publishing.

## Job manager accounts and escalation defaults
- [x] Added store-scoped manager user IDs and legacy backfill before screens: 1 of 7 typed assignments matched (LG Subaru Staff Member); 6 unmatched left blank, 5 already blank. Derived name retained only for existing report/contact consumers.
- [x] Job create/edit uses store-assigned GM/hiring-manager accounts; multi-store choices cover every picked store. Invite reuses unchanged admin-only TeamInvites with stores preselected. Escalation defaults store HR/recruiter/admin then group recruiter/admin, preserves explicit overrides; ABC defaults Staff Member (no saved phone).
- [x] Signed-in create/edit dropdown, invitation and escalation save/readback verified; no invites/messages sent or publishing. Store-role/cross-org and contact default/override tests added.

## Pre-demo cleanup
- [x] ABC email/text both practice; signed-in Demo reschedule notice and Both bulk send verified in Messages/timeline. Alicia original time restored; existing applicant unsubscribe retained. Automatic Demo delivery mock proves no provider call and timeline insert. Verification added 3 simulated notices and 1 blocked notice, no live delivery.
- [x] Messages simulated label is Sent (demo). Exactly one Add candidate button already exists; no Add applicant control. Previously Do Not Hire red warning unchanged; attention/errors also remain red, so it is not the only red element.
- [x] Revoked pending test-gm-dallas@example.com invite; checked saved revoked_at.
- [x] Current persisted scans have no active findings; fresh basic scan clear (no deep code scan). All public tables have RLS. Manual review fixed recording processing while disabled; regression rejects authorized reader with 403 before AI. Patched source-map-js 1.2.2, js-yaml 4.3.2 and transitive Zod 4.6.6; rescanned. All 433 tests pass; build OK. No finding IDs available to mark fixed; no ignores or publishing.
- [ ] Direct Zod 3 high memory-exhaustion advisory remains: scanner requires major upgrade to 4.6.6, deferred before demo due schema/form compatibility risk. Moderate Seroval advisories outside requested critical/high scope remain; coordinated framework update later.

## Employee referral bonus clarity
- [x] Job create/edit bonus picker is in its own bottom section with real tier amount/org payout days and HR/admin Settings link. Settings reuses existing tier/rule editors; referred applicant Details shows read-only bonus, preferring saved hire award. Public job display unchanged. Signed-in create/edit/Settings/Victor panel and public posting verified; 21 targeted tests pass, build OK. No database changes, saves, messages or publishing.

## Mobile menu footer
- [x] Mobile menu uses dynamic visible height and safe-area bottom spacing; links scroll independently and footer stays visible. Signed-in Chromium checks at 360×640, 360×480, 375×667 and 320×480 confirmed email/Sign out visible, Sign out hit-test tappable and click returns to /auth. Six navigation tests passed; build OK. Physical Android/iPhone browser chrome not directly tested.

## Penny settings access
- [x] Penny card now links to existing AI assistant controls in Settings > Automatic texts; compact sizing removes forced blank height for every role without changing other cards. Signed-in admin clicked through and saw enabled tone/facts/screening/handoff/pause/instructions controls; desktop/mobile card height 166px, no page errors. Eleven access/menu tests pass; no settings saved or messages sent.

## Recruiting event coverage
- [x] Finished screen pass: role-gated create/edit and legacy edit checks; All jobs preserves event scan. Signed-in create/edit and public Dallas+Plano scan verified (4 roles/2 stores), including mobile and return navigation; existing LG link unchanged. Actual GM scope RPC allows Dallas+Plano and denies whole group. Source report loads; per-event/per-store math and Analytics tests pass (35 targeted tests). Temporary events removed; no applicants submitted or messages sent. GM screen was not signed into; its options are backed by the existing authorization RPC and tested helpers.
- [x] Applied additive coverage schema, legacy backfill and scoped authorization (stores/region/group modes, per-store applicant guard).
- [x] Event picker (admin: stores/region/group; GM: assigned stores only) and public QR jobs list scoped to covered stores; event attribution preserved and validated.
- [x] Verified: admin picker options, two-store event scan shows only those stores' jobs (3 roles/2 stores), legacy LG event link unchanged, per-store counts; 424 tests pass. Temporary demo events removed.

## Applicant follow-up
- [x] Verified Ask answered authenticated Dallas interview question (4 Interviewing).
- [x] Quick chips and last-contacted filters; tested sent/demo versus queued/failed, unanswered contacts, calendar week and month boundaries.
- [x] Filter-only Ask reuses existing provider/model/options; only scoped catalogs, validated removable URL filters, no applicant records/actions; partial-match feedback verified.
- [x] Verified ABC requests: Dallas Interviewing/no reply 5 days (0), techs this month (5; Subaru unavailable explained), Dallas never contacted (12). Quick week shows 2; last-contacted and mobile/list verified. Select all shown selects 12 and opens existing composer. 28 tests pass, build OK; no sends or data/settings changes.

## Bulk messaging screens
- [x] Final bulk confirmation shows channel deliveries/stores/skips/Demo; requires typed actual-recipient count at 25+, rechecks changes before sending. Verified 3 recipients and 30 selected (25 eligible), Cancel preserves draft, wrong/right count disables/enables; 11 tests pass. No send clicked; messages 40, bulk sends 0.
- [x] Select all shown beside applicant counts on board/list; filtered Marcus selects 2, Needs attention selects 8, Clear verified; 7 selection/bulk tests pass.
- [x] Added labeled demo consent for 24 ABC example.com applicants (25 ABC applications now have consent including 1 previously consented real-address record). Six real-address records untouched; text Demo/email Live unchanged; messages remain 40, bulk sends/messages 0.
- [x] Selection-only composer with eligibility, existing templates, self-only preview and send counts; uses existing bulk RPC.
- [x] HR/admin switch in Settings > Templates and RLS-scoped Sent messages history in Insights.
- [x] ABC Dealer Group enabled only; email Live/text Demo unchanged. Authenticated board/list, three-person eligibility, merge insertion, switch/history and mobile verified; 23 tests pass, no sends/previews triggered (bulk history/message counts remain zero).

## Done (phase 1 foundation)
- [x] Multi-group accounts, private data per group, WerkandMe Admin console
- [x] Stores, jobs (post to many stores), public careers site per group
- [x] Indeed-format job feed + Google Jobs markup, source tagging
- [x] 60-second apply with resume, applicant status page
- [x] Drag-and-drop pipeline, profile, ratings, notes, timeline, "open to other stores"

## Done (Track 1)
- [x] Req fields: Fixed Ops/Variable, replacement/growth, hiring manager, target start
- [x] Only Recruiting/HR posts; others submit requests HR approves
- [x] Enterprise job bank
- [x] Store-to-store transfer, bulk stage update, bulk email

## Done (Assistant + intake)
- [x] Drag-and-drop resume upload with AI auto-fill (PDF, Word, image)
- [x] Every applicant's resume read by AI on apply (PDF, Word, phone photo, any language) into a summary + tags; filter applicants by role, seniority, education, skill/certification
- [x] Job must-haves checked by AI against every applicant (Meets / Not met / Not sure); fit score with strengths, gaps and what to confirm in the interview; "Best fit first" sort and "Meets all must-haves" filter
- [x] Adjustable fit scoring: Required vs Nice to have per must-have, group "what matters most" priorities, custom Strong fit / Worth a look cutoffs (Settings > Applicant routing)
- [x] AI summary of interview notes (all interviewers' scorecards + quick feedback): key points, strengths, concerns, what's still unclear, whether interviewers agree
- [x] Per-store assistant texting threads (candidate + hiring manager) that auto-update profile, rating, stage, and book interviews
- [x] Interviews page + add-to-calendar download

## Next
- [x] Database-only bulk messaging: disabled setting, per-store audit/message links, authenticated SQL queue RPC, opt-out/consent/Demo safeguards. Eleven database-rule tests and private rollback Demo/thread/timeline/claim flow passed; no screens or real sends.
- [ ] Live bulk email delivery (blocked: dedicated bulk email provider not configured; preserved current one-to-one sender restriction).
- [x] Fix explicit apply-link source priority over remembered store QR scans; preserve events/referrals. Nine source/scan tests passed, blocked-submit payload verified, and all six desktop applicant tabs fit and Onboarding opens. No applicant saved or messages sent.
- [x] Employee referrals: Referrals page (links, QR, bonus amounts, Paid/Void, report), ?ref= apply tagging, typed-name field, Referred-by badge with HR linking, auto 30/90-day bonuses on Hired, bell alerts when due. No texts/emails.
- [x] Add “New dealer group” on WerkandMe Admin, linking to the existing group setup page.
- [x] HR adverse-action page: pre-notice, five-business-day wait, final notice and dated report-copy confirmation; authenticated form/read verified and rule tests pass. No actual notices marked delivered in testing.
- [x] HR consent evidence review and confirmed withdrawals; authenticated review and cancellation verified, preservation tests pass. No existing consent withdrawn during testing.
- [x] Recording setup authorized and created; consent-first microphone recording, transcript, evidence suggestions and manual-only Submit verified; recording restored off. Daily private audio cleanup scheduled.
- [x] Recording paused: hidden from scorecard, Integrations and homepage at Staff Member's request (data kept).
- [x] Interview row links, sticky scorecard progress and per-interview submitted summaries; authenticated click verified, two scores picked and closed without saving, existing access unchanged.
- [x] Interview invite emails wired into manual, self-service and assistant bookings; one assigned store interviewer, signed .ics download link, ambiguous coverage flagged. Tests and real interview download verified; no live test email sent to other staff.
- [ ] Choose a connected Google calendar when staff set an interview time and create its calendar event (requires Google app-user connection setup).
- [x] Analytics Reports: four read-only reports, date/region/store filters, test toggle, print and PDF; verified real admin (7 stores) and manager (4 assigned Dallas-region stores), PDF download and phone layout. No group logo is stored, so reports use a group monogram; unavailable historical attention is labeled current.
- [x] Clean Integrations wording and matching cards, move Texting settings from Team, and verify unchanged values plus sidebar tooltip.
- [x] Texting setup: group settings, store contacts, job overrides, delivery tracking and phone opt-outs; verified policies and save/reopen controls
- [x] Texting engine: outbox with consent/STOP/texting-window checks, practice mode, Twilio adapter, inbound + delivery-receipt webhooks, assistant replies through the outbox, Claude switch (docs/texting-engine.md)
- [ ] Live SMS delivery (blocked: Twilio account + carrier registration)
- [x] Texting workflows: welcome on apply, manager summary with 1/2 replies, nudges, escalation contact, interview reminders, 30/60/90 check-ins (scheduled: /api/public/cron/workflows)
- [x] Calendars without sign-in: subscribe link (interviews show in Outlook/Google) and busy times read from each person's iCal link, set on Team, My calendar or the invite
- [ ] One-click Microsoft/Google calendar sign-in (needs an Azure/Google Cloud app registration)
- [x] Track 2 analytics page: time to first contact, aging by stage, time to fill by role/rooftop, manager response, open roles (fixed ops vs variable, per store), applicant and contacted counts, breakdowns by location/role/hiring manager/source, CSV exports
- [x] Stage changes logged to the timeline (powers first contact, aging, time to fill)
- [x] Data model update applied (regions, candidates, consent, retention dates, check-ins, event actor)
- [x] Track 2 retention: 30/60/90 by location, region and enterprise, with CSV export
- [x] Region filters on Applicants and Analytics; transfers stay in-region by default
- [x] Home page: time to hire (apply to hired), time to fill and first contact, with brand, region and role filters; to-do and stalled alerts stay unfiltered. Time to hire also on Analytics
- [x] "Also applied for" on the profile (one candidate, many applications)
- [x] 30/60/90 check-ins recorded on each hire's profile
- [x] Store/region access rules + Team page (docs/access-rules-update.md)
- [x] Enterprise templates (email + text), in-app email to one or many applicants with merge fields, unsubscribe links, Integrations page; practice mode until the sender domain is set up (docs/email-update.md)
- [x] 3-business-day untouched escalation (code; schedule it in Lovable: docs/escalation-schedule.md)
- [x] Team invites by email/link with role + store/region coverage; remove members; managers must be given coverage (docs/team-invites-update.md)
- [x] Screening (knockout) questions on jobs: answers on the apply form, unmet requirements flagged on cards/profiles, assistant doesn't re-ask (docs/knockout-questions-update.md)
- [ ] Video library + welcome/thank-you videos, applicant intro video recording
- [x] Live email (notify.workwithwerk.com verified; sending address notify@example.com, mode live)
- [ ] Live texts (blocked: Twilio)
- [~] Per-store AI HR assistant: texting, check-ins and nudges done; group settings (tone, facts, screening, hand-off) and take-over done; weekly HR summary done
- [ ] Interviews: in-person recording, Zoom/Meet/Teams transcripts, AI grading
- [x] AI interview questions tailored to each applicant (resume, application answers, texts), shown in the scorecard; protected topics filtered out; written on demand, not saved
- [x] Automated status moves from events (manager 1/2, candidate booking, offer sent, offer signed → Hired option) and HR-defined status rules (no reply, no change in stage, failed screening question)

- [x] Simplify BoldSign connection and setup into one section; verified connection checks, template save/reopen, copied production address and mobile layout.

## Done (Oct 27)
- [x] Job Share button: tagged links for free boards + QR code
- [x] Offer letters + documents to sign (BoldSign), one texted signing link, signed copy download
- [x] Interview self-scheduling with store interview hours; booking link in invite text and email
- [x] Automatic texts page: every automatic text on/off, wording, timing; check-in days; booking window
- [x] AI assistant settings: tone, facts it may share, screening topics, hand-off to a person, pause/take-over, books only real open times

## Still to do
- [ ] Background checks (partner TBD) — tracking on the profile done (Requested / In progress / Clear / Flagged, set by Recruiting/HR); vendor hookup still to do
- [x] Weekly HR summary per store: one email per person for the stores they cover, chosen day/time, preview button (off until turned on)
- [~] Interview intelligence: question kits and interviewer scorecards done (docs/interview-scorecards-update.md); recording/transcripts and AI-drafted scorecards still to do (needs consent wording, signed off by the group)
- [ ] Separate Twilio brand per client before go-live; bulk email via Resend/SES
- [x] Referrals simplified (Nov 2026): Bonus Program page, Add Referral, store referral link/QR form (no login), all-applicant lookup, store/division filters, referred list, store leaderboard, all-sources leads/hires/closing %/cost per hire (monthly spend in Settings). Quarterly drawing retired.
