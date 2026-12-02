# Dashboard: filters and tiles on top, collapsed to-do list with red dot

## What changes
1. **New order under the title:** brand/region/role filters, then the four tiles (Open jobs, New today, Total applicants, Hired), then the to-do list, then the "stalled applicants" notice and everything else as it is now.
2. **To-do list starts collapsed** as one bar: "To-do", the number of tasks (e.g. 11), and a v / ^ arrow. Tap to expand and see the same grouped list as today. Starts collapsed every time the page opens.
3. **Red dot for new tasks:** the bar shows a red bubble with the count of tasks you haven't viewed yet (e.g. "2 new"). Each new task also gets a small red dot in the expanded list. Clicking a task to open the applicant marks it viewed and removes its dot; the bubble count drops. Opening the list alone doesn't clear dots.
4. The first time someone sees the new dashboard, existing tasks are treated as already seen, so only tasks that appear afterward light up.

## Notes
- Viewed tasks are remembered per person and per device (same approach as the Applicants red dots); no database change.
- Filters still only affect the tiles, as today. Nothing else on the dashboard changes, and no messages are sent.

## Technical details
- `src/routes/_authenticated/dashboard.tsx`: move filter block + stats grid above `<ManagerTodo>`.
- `src/components/manager-todo.tsx`: collapsible header button (aria-expanded), unseen count bubble, per-item dot; task key = kind + applicant/interview id; localStorage keyed by user + org, read in useEffect; baseline set on first load; mark seen on item click.
- Pure helper for unseen counting in `src/lib/` with a small vitest test.
