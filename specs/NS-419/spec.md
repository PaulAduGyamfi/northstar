# NS-419: To approve says why each card needs you, groups them, and approves a safe group at once

Issue #1002. Parent #794. Paul, 2026-12-10: "Cut Queue fatigue: Add smart grouping/batch actions
and clear risk/confidence indicators on To approve cards."

## Rules that apply
ADR-0002, ADR-0017 (undo window), ADR-0034 item 5 (a site's card), ADR-0039 item 1 (account
steps), ADR-0046 (read rule-banked answers first), UX-014 (every grade has a why), UX-016 (undo
over confirm), APR-002. No Gate rule changes.

## What changes
1. **Why it needs you.** `GET /approvals` gives each item `needs`: reason codes worked out by plain
   code (`approvalNeeds`, `apps/api/src/approval-needs.ts`). They come from the flags the API
   already reads from storage (site, account step, Oracle signature, letter, files, by-hand offer,
   rule-saved answer, edit), plus the request's own stored facts (`readRequestFacts`,
   `packages/db`, read-only). The facts used are a form or site Northstar never sent to, and how
   many written answers count as new. Codes only, never a value. The card says them in words
   (`needWords`, `apps/web/src/approval-needs.ts`).
2. **A risk level.** Low, medium or high, from a fixed table over the same codes (`riskOf`: the
   highest of an item's reasons). It shows as a badge in words, never color alone.
3. **Grouping.** The rows under the card are grouped by their main reason (`groupOf`: account
   steps, check first, words Northstar wrote, new sites, everyday), riskiest group first, newest
   first in each.
4. **Approve all in this group.** Only items "Decide several at once" already takes
   (`batchItems`), and never a career-site application (`approve_alone_site`). The rest are listed
   as "Approve on its own card". Only low-risk cards go in a group approve. It approves through
   the same `POST /approvals/decide`, with the same undo, marked `batch: true`. "Decide several at
   once" sends that mark too. With it the server runs every approve-alone check even for one card;
   before, a single id skipped them.

## Not in this slice
- "A question you'd tick" (needs reading the tick list per card).
