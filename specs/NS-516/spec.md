# NS-516: ADR: a Publish Gateway for the Career DNA share card

Status: done (ADR Proposed, for Paul to accept before any code)
Parent: #1257 (workstream 5B, step 1) · Issue: #1290 · Requirements: DNA-007
Rules that apply: ADR-0002 (amended), ADR-0012, ADR-0018, ADR-0029, ADR-0035, Q-10

## Why
DNA-007's share card needs a public page. None of ADR-0002's four gateways covers publishing, so
the requirement asks for an ADR before code.

## Behavior
`docs/adr/0081-publish-gateway-for-the-career-dna-share-card.md` (Proposed) amends ADR-0002 with
a Publish Gateway. It covers:
- an explicit approval that no policy can give, hashed from storage, with an idempotency key;
- a random token stored only as its hash, revocable, with a 404 after revoke;
- privacy by default, with a switch per field;
- a view counter only, with no visitor data;
- publish and revoke events;
- what a public page may never show;
- rate limits;
- off by default in the local beta, with hosting left to Q-10.

It is numbered 0081 because branch ns-511 already adds an ADR-0080.

## Acceptance criteria
- [x] The ADR is Proposed, takes the next number not used on main or an open branch, and amends
      ADR-0002.
- [x] It covers every point in #1290.
- [x] No code changes.

## Failure modes
None: docs only.

## Observability
None: docs only. The ADR names the events and the span rule for the later code.

## Out of scope
Any code, migration, setting or page. Hosting (Q-10).

## Open questions
The image format (SVG or a PNG dependency) and hosting are open in the ADR.
