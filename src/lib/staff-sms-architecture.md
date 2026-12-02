# Staff SMS boundaries

- Staff identity is the existing organization-scoped membership, never user metadata or a minted login session.
- SMS reads use `staff_sms_data`, a service-only DTO filtered through current applicant access rules; the model gets only SMS-safe fields.
- SMS proposals and confirmation use service-only wrappers which verify eligibility and reuse existing action permissions/confirmation. Confirmation installs the verified sender's database claims transaction-locally and restores them before returning.
- The durable service outbox handles verification, staff answers and unknown-number replies, with current mode, membership/phone and opt-out rechecks. Applicant-directed actions retain the existing applicant outbox.
- Demo verification never enables Live staff routing; changes to the saved membership phone clear verification and the toggle.
- Shared SMS privacy checks run at queueing and delivery; raw full names are used only for scoped name matching, not returned to the model. Complex multi-step requests must be approved in the app.

Live verification and real carrier delivery were not tested. ABC remains Demo, email Practice.