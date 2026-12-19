# NS-548: Outreach wording now that approved notes go to Gmail drafts

Issue: #1395 · Parent: NS-538 (#1359) · Requirements: OUT-005 · ADR-0085

## Why
NS-538 made an approved outreach note go into Paul's Gmail drafts, and Northstar never sends it.
Two pieces of wording still described the old state. The tests pin both, so Paul decided: he
approved both changes and their test updates in agent 8's session on 2026-12-19.

## What changes
1. To approve's line for an outreach note (`APPROVE_MEANS.outreach`, `apps/web/src/approvals.ts`):
   "If you approve, this note is kept ready for your Gmail drafts. Nothing is sent, and you send it
   yourself." This matches the email reply's line.
2. The `outreach_send` switch's name becomes "Putting outreach notes in Gmail drafts" in
   `packages/domain/src/part-names.ts`, its web copy (`apps/web/src/plain-words.ts`, held equal by
   the parity test) and the setup check (`apps/worker/src/check/report.ts`).

The tests updated, as Paul approved: `apps/web/src/approvals.test.ts`,
`apps/web/src/health.test.ts` and (his second OK, 2026-12-19, after review found it) the two feed
lines in `packages/db/src/health-feed.test.ts`, which name the switch through `PARTS`.

## Acceptance criteria
- [x] To approve says an approved outreach note waits in Gmail drafts and is never sent.
- [x] Status, the feed, the setup check and every copy name the switch the same new way (parity test).
- [x] The plain-words and readability checks pass.

## Out of scope
Any change to what the switch does.
