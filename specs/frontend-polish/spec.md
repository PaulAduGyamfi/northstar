# Responsive layout and readability

Requirements include UX-001, UX-013, UX-018, UX-019 and UX-040. Use Daylight, the
shared tokens and the web rules. This pass changes presentation and navigation
within pages. Job scoring, application decisions and data access stay unchanged.

## Why

On small screens, actions were wrapping into uneven groups, some fields were
hard to read, and a floating close button could cover the question being answered.
On larger screens, unrelated gaps made it harder to scan jobs and review decisions.

## Behavior and acceptance criteria

- Verify the signed-in routes, sign-in and the missing-page view with synthetic
  data. Check light and dark themes, 320px, typical phone sizes, the navigation
  breakpoint and desktop widths. The document must fit the viewport.
- Activity shortcuts and Jobs filters stay grouped. Open the link form and
  match reasons using the keyboard. Keep job titles, grades and company marks.
- Check the application dialog, full page, answer form and table. Scrolling
  must leave the questions readable. A pickup time stays in its status column.
- Expand the access summary from both Inbox and Interviews. Keep access errors,
  missing counts and pause warnings in view, even on a narrow screen.
- Check long course and project names, the pause form, resume settings and
  job preference controls. Fields fit the card and focus clears sticky navigation.

## Failure modes and observability

Keep existing empty, error, waiting and retry states. An unreadable access or
health response leaves the permission details visible. No new data collection,
analytics, requests or writes are needed.
