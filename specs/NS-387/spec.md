# NS-387: Greenhouse never records a submission without its confirmation page

Status: approved (autonomous lane, ADR-0016)
Requirements: APPLY-002, RES-* (fail small: a doubtful ending is a handoff, never a silent "submitted")
Parent: #811 (from #794 item 9). Rules: `.claude/rules/gateways.md`, ADR-0002, ADR-0007.

## Why

Greenhouse's `isConfirmation` takes a submission as done when the URL path ends in
`/confirmation` **or** the page text holds "thank you for applying". The text alone can come from
the employer's job description, a form shown again after a failed submit, or a script on the page.
`pageText` keeps the contents of `<script>`, `<style>`, `<template>` and `<noscript>`. A false
match records `submitted`, so Paul never gets a card for that application.

## Behavior

- Greenhouse's `isConfirmation` needs both: the `/confirmation` path, and "thank you for applying"
  in the page's visible text. This is the same rule SmartRecruiters' marker already uses.
- `pageText` (`adapters/adapter.ts`) drops `script`, `style`, `template` and `noscript` elements
  and their contents before it strips tags. Every adapter's text marker then reads visible words
  only.
- Lever's and Ashby's markers are unchanged, apart from no longer matching script text: neither
  site can submit today (#794 items 5 and 7).
- A real confirmation that doesn't match ends as `no_confirmation`, a handoff. That stays visible
  and is the safe direction. Recording a real Greenhouse confirmation is #794 item 8 (Paul's).

## Acceptance criteria

- [ ] A Greenhouse form page whose text says "Thank you for applying" is not a confirmation.
- [ ] A `/confirmation` page whose only "thank you for applying" is inside a script is not a
      confirmation.
- [ ] A `/confirmation` page with the visible words is a confirmation.
- [ ] `pageText` leaves out the contents of script, style, template and noscript.
- [ ] The existing driver, submit and beta tests still pass.

## Out of scope

Lever's and Ashby's OR rules, recording real pages, and the generic recognizer (#794 item 4).
No migration.
