# Applicant profile panel cleanup

All changes are in the applicant profile panel (the screen that slides in when you open an applicant).

## 1. Top action row: Source, Email, Text
- Drop the word "Source". Only the dropdown shows (it still says Indeed, Website and so on).
- New order from left to right: Source dropdown, Email, Text. Email and Text sit on the right, where your thumb is when you hold a phone.
- All three fit on one line on a phone.
- LinkedIn, the stage dropdown, stars and "Move to talent pool" go on the next line, as they do now.

## 2. X close button always visible
- Today the X scrolls away with the page. It will be pinned to the top-right corner so you can see it at every scroll position.

## 3. Quick link to the resume
- A clear "Resume" button sits at the top next to the applicant's name. It opens the file the applicant uploaded in a new tab.
- When an applicant has no resume, the button shows "No resume" and you can't tap it, so you know right away.

## 4. Tabs fit without sideways scrolling
Six tabs are too many for a phone. I'll combine them into four, and all four fit on screen:

```text
Overview | Messages | Interview | Notes
```
- **Overview** keeps what it shows now.
- **Messages** stays the same.
- **Interview** stays the same, and the offer letter and checks (background check, documents) move to the bottom of this tab. That was the old "Offer" tab, the step right after the interview.
- **Notes** stays the same.
- **Onboarding** only appears for hired applicants and replaces "Interview" for them, so the row still shows four tabs.
- The arrow fade on the right edge goes away because nothing is hidden anymore.

Nothing saved or sent changes. Only the layout moves.

## Technical details
- File: `src/routes/_authenticated/applicants.tsx` (ApplicantPanel).
- Close button: render our own sticky close button inside the sticky header (`SheetClose`) and hide the default absolute one, so it stays pinned while the sheet scrolls.
- Tabs: `PANEL_TABS` becomes overview/messages/interview/notes (+ onboarding swapping interview when hired). Render the offer/check content under the interview tab, then remove the `tabsRef` scroll-fade logic. Use evenly spaced `flex-1` tabs.
- Resume: reuse the existing `openResume` signed-URL flow and keep the private bucket.
- Check at 360px and 393px wide with Playwright.

## Questions for you
- For hired applicants, is it fine for Onboarding to replace Interview, or should it replace Overview?
