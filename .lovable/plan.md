# ABC Dealer Group: overdue inventory (read-only, Nov 27 2026)

Nothing changed. All figures come from read-only queries against the live database.

## 1. Where "Overdue" shows in the app
- New Hires list: "N overdue" pill, from onboarding_checklist_items (not done, due_date before today in the store's time zone).
- Onboarding panel on each new hire: "Overdue" on those same items.
- Applicants list: "Overdue · In [stage] N days" badge, worked out from status_reminder_rules plus status_changed_at. It is not a task.
- Not labeled Overdue: dashboard to-do, Ask nudges (assistant_nudges), manager reminder texts (hiring_reminder_items), referral bonuses.

## 2. Overdue onboarding items: 16 items across 9 hires (all required, all hires at Hired)
| Due | Item id | Title (type / who) | Hire | Job / Store | App id | Phone | Checklist |
|---|---|---|---|---|---|---|---|
| 11-02 | 91f86701 | I-9 Sec 2 (manager_task/manager) | Marcus Bennett | Sales / Dallas | d49b9791 | +1212555-0141 | in_progress |
| 11-18 | 2e82a93e | Signed offer letter (form/new_hire) | Bobby Tran | Parts / Arlington | 3a2b5b44 | 682-555-0127 | not_started |
| 11-18 | 3e38e4d5 | Signed offer letter | Priya Raman | Controller / Houston | 8383f6a8 | 713-555-0118 | not_started |
| 11-19 | 41b6c311 | Signed offer letter | Jenny Park | BDC / Plano | a98c32a3 | +1212555-0121 | not_started |
| 11-19 | a1f60385 | Signed offer letter | Tanya Ruiz | Sales / Dallas | f449a351 | +1212555-0139 | not_started |
| 11-22 | 87012da9 | Signed offer letter | Derek Holloway | Sales / Dallas | c6330b7e | 214-555-0173 | not_started |
| 11-22 | a1fe7c68 | Signed offer letter | Jasmine Carter | Sales / Dallas | 46e3241d | +1212555-0120 | not_started |
| 11-23 | b5e613f8 | I-9 Sec 2 | Bobby Tran | | 3a2b5b44 | | |
| 11-23 | e64fca11 | I-9 Sec 2 | Priya Raman | | 8383f6a8 | | |
| 11-23 | a4f9c996 | Signed offer letter | Tasha Brooks | BDC / Plano | 5f5ccc05 | +1212555-0123 | not_started |
| 11-24 | 78e45bf1 | I-9 Sec 2 | Jenny Park | | | | |
| 11-24 | 394e27ca | I-9 Sec 2 | Tanya Ruiz | | | | |
| 11-25 | d7f2e68e | I-9 Sec 2 | Derek Holloway | | | | |
| 11-25 | 9c486dfc | I-9 Sec 2 | Jasmine Carter | | | | |
| 11-26 | fe241b45 | I-9 Sec 2 | Tasha Brooks | | | | |
| 11-26 | 579c5cf3 | I-9 Sec 2 | Tyler Brennan | Service Adv / Fort Worth | ded21f97 | +1212555-0140 | not_started |

Exclusion flags: none of the 9 hires has an email, so all fail the "@example.com" rule. Their phones use 555 as the exchange behind a real area code, not 555 as the area code. Marcus Bennett is also linked to Staff Member's QA contact. Under the current hard rules, **0 of 16 items are eligible**. To close 60–75% (10–12 items, oldest first), Staff Member has to state that these 9 named hires are fake, or loosen the email rule for them.

## 3. Other overdue-like records (counted only)
- Applicant Overdue badges: 33 in total (New 20, Screening 2, Interview 7, Offer 3), using the same rule as the badge. Excluded: Staff Member (x2), Applicant B, Applicant A, sam smith, the QA Plan/Ask/Test records, Quinn/Riley/Sam/Pat Test*. Records that pass every rule: Trevor Lindqvist, Hector Salinas, Brianna Kowalski, Jamal Whitaker and Megan Castellano (5 New). The rest have no email: Alicia Freeman, Andrea Whitfield, Marcus Webb, Priya Nair, Rick Callahan, Marcus Benett, Luis Ramirez, Monica Reyes.
- Ask nudges (active, status "new"): 126. no_contact 44, new_uncontacted 38, offer_pending 24, no_feedback 20, spread across 8 staff users. They repeat the same people (Applicant B, Pat Testphoto2/3, QA Taylor Brooks, Rachel Nguyen, Rob Delgado, Alicia Freeman, Andrea Whitfield, Priya Nair, Marcus Webb, Kyle Andersen, Rick Callahan, Marcus Benett).
- Manager reminder items: 52 in total, 46 with no reply. They include Applicant A, QA and Pat Test entries (excluded), plus Alyssa Navarro, Jamal Whitaker, Rob Delgado, Derek Holloway, Tanya Ruiz and others.
- Referral bonuses: none in ABC, so none overdue.
- Dashboard to-do: the browser works this out live and it isn't stored. I didn't list it by name. That needs a signed-in browser view.

## 4. Message baseline (ABC)
- messages: 457 in total (simulated 164, received 100, sent 87, delivered 62). Queued, pending, scheduled or sending: **0**.
- sms_service_outbox: 24 (sent 14, simulated 10).

## 5. Can closing these send anything?
- Onboarding item completed: triggers onboarding_items_guard (guard_onboarding_change) and onboarding_items_status (refresh_onboarding_status). Neither contains any queue, messages, outbox, email or HTTP call. They only update checklist status. **No message.**
- Dismissing an Ask nudge: assistant_nudges has no triggers. **No message.** (The daily nudge job may create the nudge again if the cause still exists.)
- Referral bonus paid or voided: only guard_referral_org runs, with no messaging. **No message.**
- Manager reminder items: guard_reminder_item_scope only checks scope.

## Next step (later, data-only)
Wait for Staff Member to decide whether the 9 named hires count as fake. Then mark the oldest 10–12 items complete in one ABC-scoped transaction, and check again that 0 messages are pending and the outbox is still at 24.
