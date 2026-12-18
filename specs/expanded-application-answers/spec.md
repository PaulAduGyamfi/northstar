# Review application answers on a phone or desktop

Requirements include UX-001, UX-018, UX-019, UX-041 and APR-001.
See ADR-0034, ADR-0058 and the web rules for the approval queue.

## Why

A question, its answer and the editing restriction used to share one muted paragraph.
Long strings could make the entire page scroll sideways on a phone.

## Behavior and checks

- Open **Show the answers** in Review. The panel shows a count, each question above
  its full answer in form order, and any batch controls next to the answer they affect.
- Keep long links inside the card at 320px. Preserve paragraph breaks on every page.
- Keep choice answers visibly read-only. Edit opens the text answers. Cancel discards
  changes. Hide returns keyboard focus to Show the answers.
- Keep the job site, signing terms, later-page usage limits and unchecked choices visible
  for forms without a prepared package. No contact values are added to the view.
- Keep focus in a different field if the user moved there while waiting for the preview.

The offline Chromium test uses synthetic data. Check light and dark themes visually.

## Failures and scope

An unreadable response keeps the existing retry message and review gate. No new API,
storage, logging, submission or approval behavior is needed.
