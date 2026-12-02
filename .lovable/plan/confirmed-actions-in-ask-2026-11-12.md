# Confirmed actions in Ask

## What will change
Upgrade the existing Ask conversation and Insights Ask using the same appearance and shared confirmation cards. Conversation history stays in memory; only proposed actions and their outcomes are saved.

### 1. Database first
Add `assistant_actions`, recording the group, requesting user, action type, applicant/job target, exact details, result/error, and proposed/confirmed/cancelled/done/failed timestamps and status.

Keep each action private to its requesting user and within their current group/store permissions. Prevent editing a proposal's target or details after creation. Confirm and Cancel operate on the saved action, not details supplied again by the browser.

### 2. Five actions, explicit confirmation
- **Change stage:** show the applicant and destination stage; retain the existing extra rejection confirmation, HR-only Do Not Hire, and automatic talent-pool rules.
- **Send text:** show the exact message, applicant, Demo/Live mode and applicable delivery timing. Reuse staff texting, consent, STOP opt-outs, texting window and persistent human takeover. Report simulated, queued, sent, blocked or failed accurately.
- **Add note:** show the exact note; preserve existing notes and the authored note history.
- **Schedule interview:** show the applicant, date, time, time zone, duration and location. Ask for missing details rather than inventing them. Reuse the existing staff-booking behavior, including interview stage and normal applicant/interviewer notices; disclose those notices in the card before confirmation.
- **Set applicant stars:** show the proposed 1–5 profile rating; keep interview-feedback ratings separate.

Existing confirmed interview feedback remains available; no unrelated features or wording changes.

### 3. Permissions and clear outcomes
Check current permissions before showing a card and again at confirmation. Explain denials plainly. When a name matches multiple accessible applicants, ask which one, with store/job context; never choose silently.

Confirm runs only the saved proposal once. Cancel records cancellation without changing the applicant. Completed actions show their result in chat and add an applicant timeline entry beginning **“Done by Penny for [user name]”**, with the action details. Failures remain visibly failed, never presented as done; repeated clicks or retries must not duplicate texts, notes or interviews.

## Technical approach
- Use the existing authenticated Ask server functions and RLS clients for ordinary reads/writes; privileged messaging work starts only after authorization and uses the existing outbox.
- Apply the schema through the migration tool, with grants, RLS, org/target validation, immutable proposals and controlled state transitions. Verify the actual schema before writing dependent code.
- Extract shared staff texting/booking helpers where necessary rather than calling server-function RPCs from other server functions.
- Extend the existing proposal tool and action schemas. Preserve the selected Ask model and read-only reporting tools; adapt only the affected inference call to the supported Gateway SDK contract if required.
- Use the current confirmation-card UI as a narrowly scoped compatibility exception to a chat redesign: this task explicitly preserves the existing look and conversation controls.

## Verification and boundaries
Add focused tests for all five actions, current-role/store/group restrictions, ambiguity, cancellation, immutable details, repeated confirmation and accurate outcomes. Verify signed-in Ask and Insights Ask at desktop, 360px and 390px, including clear-chat behavior and fresh conversations.

Use a clearly labeled fake applicant in a Demo group for safe end-to-end checks; never send real texts/emails, change ABC's Live setting, touch protected applicants, or publish. Live delivery remains untested unless separately authorized.