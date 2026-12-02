# Recruiter reply Inbox

## What will change
- Give each applicant an assigned recruiter, using the job’s escalation contact first, then the existing store HR/recruiter default. Only a real group member with access to that applicant can be assigned. Unmatched contacts stay visibly unassigned rather than guessing.
- Save every applicant reply as unread for that recruiter, even when Penny is answering. Show both texts and emails with sender, date, and message content in Messages and the timeline.
- For replies during staff takeover, HUMAN requests, pay questions, or Penny handoffs, create an in-app alert and queue a recruiter text through the existing texting safeguards. Ordinary replies remain visible without interrupting Penny.
- Add an Inbox listing applicants with unread replies, newest first, and a red unread count in navigation. Opening Messages marks the replies the authorized reader actually loaded as read; later replies remain unread.
- Flag missing job escalation coverage with “Set escalation contact,” opening the existing job editor. Preserve the current appearance and other wording.

## Email limitation and decision
The current email service sends messages but does not receive applicant replies. Its event notifications cover bounces and unsubscribes, not incoming email. ABC also has no reply-to mailbox configured.

Outbound email history can be included immediately. Real inbound email needs a connected receiving mailbox or receiving service; a webhook alone cannot make replies arrive. Keep existing sending and Practice/Live rules unchanged. Before completing inbound email, choose the mailbox that should receive applicants’ replies; no new provider, mailbox, or email setting will be activated without your approval. Penny’s existing automatic responses remain SMS-only unless you request email automation separately.

## Technical details
- Apply the additive database migration before application code: `applications.assigned_recruiter`, message recipient/read timestamps, indexes, org/member/store validation, and scoped read-marking RPC. Backfill recruiter ownership without sending notifications or making old messages newly unread.
- Preserve immutable message content and prevent readers from marking another recruiter’s replies read. Allow authorized staff to view scoped conversations; owner read flags and group visibility must not weaken applicant RLS.
- Use the existing inbound SMS path, notifications, and `queueText`; deduplicate provider retries and escalation alerts. Recheck recipient access and phone availability before queuing. Do not reroute candidate replies into manager-decision parsing.
- Reuse saved `messages` email rows and current email sending; do not create another email outbox. Implement receiving only against the selected service’s authenticated, signature-verified event contract.
- Keep Inbox reads authenticated and scoped; count unread replies, group by applicant, and avoid marking messages read merely by listing them.

## Verification
- Use only new, labeled QA applicants in ABC. Put ABC texting in Demo before any sending-capable test, keep email Practice, archive/cancel QA leftovers, and restore ABC texting Live afterward.
- Test recruiter default priority, missing/ambiguous contact behavior, unauthorized/cross-group access, duplicate inbound events, normal Penny replies, takeover/HUMAN/pay/handoff alerts, and read/unread counts.
- Verify Messages, timeline, Inbox and navigation on desktop and at 360px. Verify inbound email end-to-end only after its receiving connection is available; report that separately if blocked.
- No real texts/emails or publishing during implementation checks.