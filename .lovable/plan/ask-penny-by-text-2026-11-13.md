# Ask Penny by text

## Scope and safety
- Add staff texting to the existing Ask experience without replacing applicant conversations.
- Keep ABC texting in Demo and email in Practice throughout implementation and testing. No real messages or publishing.
- Preserve STOP and existing manager/reminder codes ahead of staff Ask routing.

## Database first
- Store phone-verification fields and the default-off Ask-by-text setting on each user's existing, organization-scoped staff profile (`org_members`). There is no separate profiles table today; using the existing staff record avoids duplicate phone numbers and cross-group settings.
- Add private, organization/user-scoped `sms_staff_sessions` records for incoming text, reply, pending action and timestamps.
- Add durable verification challenges, attempt/send limits, daily staff usage claims and unknown-number reply claims. Store only hashed verification codes; expire codes and limit guesses.
- Bind verification to the exact current phone number. Changing the phone invalidates verification and disables Ask by text.
- Reuse `assistant_actions`; add text-channel attribution and 15-minute expiry for pending SMS confirmations, with duplicate-safe confirmation.

## Staff phone settings
- Add “Verify my phone for texting,” a six-digit code entry and “Ask Penny by text” beside the existing personal settings.
- Enable the toggle only after verification. Demo verification is clearly simulated and must not count as proof of phone ownership for Live use; Live requires a real verification.
- Make the controls usable at 360px without changing the surrounding appearance.

## Text routing and Ask
- Resolve the receiving store/group first. After STOP and manager/reminder codes, route only uniquely matched verified, enabled staff numbers into staff Ask; otherwise use the applicant flow.
- Use the same Ask tools, action types and permission checks, with all reads restricted to the sender's currently authorized stores/jobs. Do not create an ordinary login session or grant wider access to authenticate SMS.
- Hiring-only answers; ambiguous applicants require clarification.
- Changes produce an exact short proposal plus “Reply YES to confirm or NO to cancel.” Nothing executes without a valid, unexpired confirmation by that same staff user in that group.
- Requests needing several actions direct staff to the existing in-app plan approval screen rather than silently approving a plan by text.
- Completed actions retain existing timeline logging with “Done by Penny for [user] (by text).”
- Staff Ask replies can be delivered at any hour; applicant-directed actions retain consent, STOP, Demo/Live rules and texting windows. Cap staff Ask requests at 50 per user per day.
- Unknown numbers receive the specified reply at most once per 24 hours, with STOP still honored.

## SMS privacy
- Give staff Ask only SMS-safe applicant details: first name/last initial, stage, dates and login-required applicant links. Do not pass sensitive profiles, resumes or internal notes into SMS answers.
- Protect applicant replies from references to other applicants or internal notes.
- Apply an outgoing SMS safety filter at queueing and immediately before delivery, including existing SMS paths. Detect phone, email and SSN-like patterns; fall back to the specified safe link message. Also guard the other prohibited categories and full applicant names before delivery.
- Verification-code messages are purpose-specific and may contain only the six-digit code, never applicant information.

## Verification
- Add and run focused tests for scoping, verification expiry/guesses/phone changes, routing priority, 15-minute action expiry, YES/NO ownership and duplicate handling, 50/day limits, 24-hour unknown replies, privacy filtering and applicant texting regressions.
- In ABC Demo, simulate Staff Member's number asking the Dallas weekly count and proposing the Jordan Pike 2 stage change, then YES; show the result and restore that QA applicant's original stage afterward.
- Simulate an unknown-number reply and an applicant interview-time question. Check saved replies for prohibited information.
- Check personal settings and the Demo transcript on desktop and at 360px. Clearly distinguish simulated verification/texts from real carrier verification, which will remain untested.

## Technical boundaries
- Use existing TanStack server functions/routes and the existing SMS outbox; no new provider or paid service.
- Use service-only, narrowly defined database wrappers for SMS-authenticated reads/confirmation that recheck membership and run existing permission rules as the verified sender. Never expose an arbitrary SQL executor or use administrator access as a substitute for role/store authorization.
- Keep verification/unknown-number delivery durable and subject to current group mode and opt-outs, with delivery-time rechecks; do not send directly from the incoming webhook.