# NS-516: ADR: a Publish Gateway for the Career DNA share card

Status: done (ADR Proposed, for Paul to accept before any code)
Parent: #1257 (workstream 5B, step 1) · Issue: #1290 · Requirements: DNA-007
Rules that apply: ADR-0002 (amended), ADR-0018, ADR-0029, ADR-0035, ADR-0024, Q-10

## Why
DNA-007's share card needs a public page. None of ADR-0002's four gateways covers publishing, so
the requirement asks for an ADR before code.

## Behavior
`docs/adr/0080-publish-gateway-for-the-career-dna-share-card.md` (Proposed) amends ADR-0002 with
a Publish Gateway. It covers:
- an explicit approval that no policy can give, plus an idempotency key;
- a random token stored only as its hash, revocable, with a 404 after revoke;
- privacy by default, with a switch per field;
- a view counter only, with no visitor data;
- publish and revoke events;
- what a public page may never show;
- rate limits;
- off by default in the local beta, with hosting left to Q-10.

## Acceptance criteria
- [x] The ADR is Proposed, numbered after main's highest (0079), and amends ADR-0002.
- [x] It covers every point in #1290.
- [x] No code changes.

## Out of scope
Any code, migration, setting or page. Hosting (Q-10).
