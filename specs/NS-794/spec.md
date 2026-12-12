# NS-794: recognize a generic site's visible submission receipt

Status: implemented slice of #794, item A4
Requirements: APPLY-002, APPLY-006, APPLY-008
Rules: ADR-0002, ADR-0034, ADR-0016

## Problem

The generic browser filler presses Submit and then always records `no_confirmation`, except on Ashby. This sends an application that the site visibly accepted to "Need you."

## Behavior

- After a press, accept a generic receipt only when the browser is still on the approved HTTPS host, its path changed, the application form and submit button are gone, and visible receipt words appeared after the press.
- The real browser driver must return its before and after visible text, HTML, and form state for generic sites; a gateway-only fake cannot establish that the production driver supplies these facts.
- Read only visible text, not HTML or hidden script text. Ashby keeps its narrower site-specific rule.
- Store the same proof and submitted status as other confirmed browser submissions.
- Keep `no_confirmation` for ambiguous pages. Never submit twice to resolve uncertainty.

## Verification

- Unit cases cover positive evidence, a same-page message, words shown before the click, an unremoved form, absent evidence, and a different host.
- A gateway case checks that one generic press stores proof and moves the application to `submitted`.
- A real Chromium test checks that the generic browser driver captures the evidence after one synthetic page press.
- The worker's full generic submission regression runs PGlite, approval, the worker activities,
  the checking proxy, real Chromium, and a local career-site stub. It checks one POST, one proof,
  `submitted`, no handoff, and replay without a second POST. A changed form still sends nothing.
