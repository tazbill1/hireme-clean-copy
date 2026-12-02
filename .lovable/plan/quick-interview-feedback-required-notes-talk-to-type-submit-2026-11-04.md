# Quick interview feedback: required notes, talk-to-type, Submit button

## What changes for the manager
1. **Notes are required.** The Notes box gets a "Notes (required)" label. Tapping Submit with empty notes shows a red message under the box ("Add a few words about the interview") and does not submit.
2. **Microphone button** sits inside the Notes box, bottom-right corner.
   - Off: outline mic icon.
   - Tap once: button turns greenish-yellow (logo color) with a pulsing ring and a red "Recording…" dot/label above the box. Words appear in the box as you talk.
   - Tap again: button returns to normal. If words are still arriving, the box shows a small spinner with "Transcribing…" until text lands.
   - Text stays fully editable; typing still works anytime. If the phone browser can't listen, a short note says to type or use the keyboard mic.
   - No audio is saved anywhere.
3. **Submit feedback button** directly under the Notes box, full width so its edges line up exactly with the Notes box. Shows "Submitting…", then "Feedback submitted" with a check, and closes the dialog.
4. Ratings and toggles still save quietly in the background as today (so nothing is lost if the dialog closes), but feedback only counts as submitted after Submit with notes.

## Technical details
- `src/components/quick-interview-feedback.tsx`: label, required validation, mic button, recording/transcribing states, full-width `Submit feedback` button calling the existing `save_quick_interview_feedback` RPC (flush pending autosave, then save; close on success).
- Reuse the dictation logic from `use-ask-dictation.ts` by generalizing it into a shared `use-dictation.ts` hook (Ask keeps working via a thin wrapper) and add a `transcribing` state: true from tap-off until the recognizer's `onend`/final result.
- Colors via existing `chartreuse` / `destructive` tokens.
- Tests: notes-required rule (empty/whitespace blocked, text allowed) and dictation toggle states (off → recording → transcribing → off).
- No database changes, no messaging, access unchanged.
