# hireme cleaned copy — review notes

This is a **private, cleaned snapshot** for review. It is **not** connected to Lovable or to the original GitHub repository. Snapshot rebuilt 2026-12-02 09:08 CST (America/Chicago).

- Original (unchanged, read-only): `tazbill1/remix-of-dealer-talent-harbor` (private), branch `main`, commit `7f985e06bfa31f9c1004e72f0305890d13c5a458`.
- Git tree at that commit: **819 files** (blobs). This copy includes **816** of those files. Every included file was SHA-verified against the git tree (git blob SHA of the fetched original, before redaction). Two extra files are in this folder only: `.env.example` and this notes file (818 files excluding `.git`).

## What was changed in this copy only

- Real staff and applicant names were replaced with placeholders (`Staff Member`, `Applicant A`, `Applicant B`). Standalone staff first names in docs, comments, and tests were also replaced (the phrase “Name and Name” of two staff first names became `staff`).
- Real (non-555) phone numbers were replaced with `555-01xx` or `+1555…` placeholders. Existing 555 placeholder numbers (including 555 as the exchange, e.g. `212-555-xxxx`) were left alone.
- Real-domain emails (company, notify, and personal inbox domains found in docs/tests) were replaced with `@example.com` addresses (`staff@example.com`, `support@example.com`, `notify@example.com`). Synthetic test domains (`example.com`, `b.co`, `else.com`, and similar) were left as-is.
- A physical street address on the legal page was replaced with a placeholder address.
- `.env` was **not** copied. `.env.example` lists the key names only (Supabase-related). `.gitignore` was updated in this copy to ignore `.env` / `.env.*` while keeping `.env.example`.
- Git history was not copied. This folder starts with a single fresh commit and has no remote.
- 36 of the 816 included files differ from the original tree SHA because of the redactions or the `.gitignore` update above. The other 780 match the original git blob SHA exactly. Unredacted SHA-verified originals were kept privately in the work folder (not in this zip).

## Redaction kinds (counts of files, not values)

Names, first names, emails, phones, and one address were changed only in this copy, in these paths:

- Names / first names: `.lovable/plan.md`, `.lovable/plan/ask-penny-by-text-2026-11-13.md`, `CLAUDE.md`, `roadmap.md`, `src/lib/demo-lead.functions.ts`, `src/lib/friendly-sms.ts`, `src/lib/friendly-sms.test.ts`, `src/test/display.test.ts`, `src/test/group-admin-job-summary.test.ts`, `src/test/job-contacts.database.test.ts`, `src/test/job-contacts.test.ts`, `src/test/sms-history.test.ts`
- Emails: `roadmap.md`, `src/components/legal-page.tsx`, `src/lib/demo-lead.functions.ts`, `src/lib/messaging/core.ts`, `.lovable/plan/send-boldsign-documents-to-applicants-2026-10-27.md`, `src/routes/_authenticated/integrations.tsx`, and several tests (`applicant-portal-email`, `assistant-style`, `email`, `interview-staff`, `invites`, `job-contacts.database`)
- Phones (formatted or E.164): `CLAUDE.md`, `roadmap.md`, `src/components/team-invites.tsx`, `src/routes/_authenticated/team.tsx`, `src/lib/invite-phone.test.ts`, `src/lib/messaging/outbox.server.ts`, and several tests (`assistant-keywords`, `group-admin-job-summary`, `offers`, `staff-sms`, `staff-sms-inbound`, `staff-sms-phone`, `staff-sms-routing`, `texting-flow`, `texting-lifecycle`)
- Address: `src/components/legal-page.tsx`

A final idempotent rescan of the cleaned tree found no leftover mapped names, staff first names, real-domain emails, real (non-555) phones, or original address lines.

## Secret scan

- `src/test/public-application-regressions.test.ts` contains a test assignment of a UUID-like `token` fixture (generic-api-key-assignment pattern). It is not a live credential and was left as-is.

## Gaps — not in this copy

- **`.env`**: omitted on purpose (secrets). Only key names are in `.env.example`.
- **`public/favicon.ico`** and **`public/sms-opt-in.png`**: not included. Both the GitHub file tool and the Lovable `read_file` tool return these as text and corrupt the raw bytes (non-UTF-8 data is lost). **Copy these two files from the original repo manually.** No other files from the original tree are missing.

All 819 original-tree blobs are accounted for: 816 included + 1 omitted (`.env`) + 2 binary gaps.

## Important

Do not push this copy to the original repo. Do not make this copy public until you have reviewed it.

Nothing in the original GitHub repo or Lovable project was modified. Only read tools were used. There is no git remote on this copy.
