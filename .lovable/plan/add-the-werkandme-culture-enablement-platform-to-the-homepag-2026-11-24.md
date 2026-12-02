# Add the WerkandMe Culture Enablement Platform to the homepage

## What visitors will see
Right under "The employee journey, start to 90 days." (the six numbered cards), a new wide banner card:

- Small label: **Beyond hiring**
- Heading: **WerkandMe Culture Enablement Platform** (with "Culture Enablement" in the brand gradient, like the heading above)
- One line: "Hiring is step one. WerkandMe's core platform keeps your people engaged, recognized and growing long after day 90."
- Button: **Explore features** → opens https://www.werkandme.com/explore-features/ in a new tab

It matches the existing card style, stacks neatly on phones, and nothing else on the page changes.

## Technical details
- Edit only `src/routes/index.tsx`: insert a section between `<Journey … />` and `<FaqList />`.
- Use existing tokens (`text-brand-gradient`, card/border/primary button styles); link uses `target="_blank" rel="noopener noreferrer"`.
