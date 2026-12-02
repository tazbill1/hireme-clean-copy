# Applicant profile: tidy the top of the panel

Applicant profile panel only.

1. **Name line:** Remove the Resume / No resume button from beside the name so long names get the full width.
2. **Resume card:** On the Overview tab, add a "Resume" card directly above the "LinkedIn profile" card, same style. "Open" button opens the uploaded file; if none, shows "No resume uploaded" in grey.
3. **Source moves to Overview:** Take the Source dropdown out of the top action row and put it in its own card on the Overview tab, below the Highlights box and above "Open to other stores". Labelled "Source". People who can't edit it see it as plain text.
4. **New Call button:** The top action row becomes Call, Email, Text. Call opens the phone's dialer with the applicant's number. If there's no phone number, Call and Text are hidden (same as Text today).

## Technical details
- `src/routes/_authenticated/applicants.tsx` only.
- Call: `<a href="tel:...">` button with the Phone icon; Text switches to the MessageSquare icon so the two are distinct. Buttons share the row with `flex-1`.
- Source card reuses the existing select / `canEditSource` / `onUpdate({ source_channel })`, inserted just before the "Open to other stores" switch.
- Resume card reuses `openResume`.
- Check at 393x852 that the name and the action row fit.
