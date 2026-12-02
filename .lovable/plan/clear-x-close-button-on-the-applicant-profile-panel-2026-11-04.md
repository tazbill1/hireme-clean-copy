# Clear X close button on the applicant profile panel

## What changes
The applicant profile's close button (top right) is already an X, but it's tiny and faded, so on a phone it can look like a "v". It becomes a bold, easy-to-tap X:
- Bigger X icon, full strength (not faded).
- A round 44px tap area with a light gray circle behind it so it reads clearly as "close".
- Same spot in the top right; the applicant's name won't run under it.

Only the applicant profile panel changes; other panels keep their current close buttons.

## Technical details
- `src/routes/_authenticated/applicants.tsx`: give the profile `SheetContent` a class that targets its built-in close button (e.g. `[&>button:first-child]:size-11 ... [&>button:first-child_svg]:size-6 opacity-100 rounded-full bg-secondary`) and add right padding to the profile header so the name clears the button.
- No change to the shared sheet component, data or behavior.
- Check on a 393px-wide phone screen with a profile open.
