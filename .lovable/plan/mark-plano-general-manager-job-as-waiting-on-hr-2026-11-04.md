# Mark Plano General Manager job as Waiting on HR

## What changes
1. **Data:** Change the "General Manager" job at ABC Motors Plano from Open to Waiting on HR. The top "Waiting on HR" button will then show 1 inside a red circle. It comes off the careers site and job feeds until HR approves it again.
2. **Job list label:** For jobs waiting on HR, the small blue status label in the job row becomes greenish-yellow and reads "HR". Open and closed jobs keep their current labels.

Note: the default Status filter is Open, so this job will only show in the list when you tap "Waiting on HR" or pick that status.

## Technical details
- One data update: `jobs` id `7de9344f-232d-4476-a37a-b8ada4ed20b4`, set status to `requested`. No schema change.
- In `src/routes/_authenticated/jobs.tsx`, the row Badge: when `status === "requested"`, use `bg-chartreuse text-navy` and show the text "HR".
