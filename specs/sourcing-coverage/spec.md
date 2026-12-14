# Sourcing coverage and direct-only search

Status: approved for implementation
Requirements: SRC-003, SRC-005, SRC-006, SRC-008, SRC-009, SRC-010
Rules: ADR-0003, ADR-0012, ADR-0015, .claude/rules/db.md, .claude/rules/tests.md

## Why
An aggregator can link to exactly the posting an employer lists. Skipping that link
loses the evidence needed to tell which openings appeared in both channels.

## Behavior
Use the scheduled watchlist for employer boards and permitted feeds. Accept structured
job rows from an aggregator, normalize them and retain evidence of each channel even
when they share one canonical URL. Direct-only search requires positive employer
evidence and no observed feed evidence. Explain the scope of that signal.

## Acceptance criteria
- [x] Synthetic feed and employer polls in either order give one job with both channels.
- [x] Repeated polls are idempotent. A feed alone cannot establish employer evidence.
- [x] Structured rows normalize compensation and work model. Expired and obvious scam
      rows stay out of active results.
- [x] Direct-only results exclude closed jobs and jobs with unknown provenance.
- [x] Missing feed items and failed reads never close an employer posting.

## Failure modes
Malformed items are skipped. An invalid document goes through board backoff.
Channel evidence can be retried on the next poll.

## Observability
Use poll counters and fixed error names. Keep posting text and links out of traces.

## Out of scope
Background scraping of restricted boards, purchasing data, and claims about sites
outside the configured watches. No inference of sponsorship from an employer name.

## Open questions
Which licensed feeds and external employer datasets will be available?
