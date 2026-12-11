# NS-432: one meaning per word, one main button per card, honest fit scores

Parent: #794 (Paul's audit, 2026-12-10, agent 3's first-hour walk). Issue #1024. Requirements:
UX-014 (every score has a why), UX-020 (one vocabulary), the plain-words rules (NS-292, NS-328).

## Items and fixes

1. **"Sending applications" means three things.** Account's row for "Send applications for me"
   reads "Sending without asking" (`AGENT_ROWS`, `apps/web/src/account.ts`). "Sending
   applications" stays the `auto_apply` switch's name only.
2. **The wrong next step in "Your results".** `resultsNext` takes the counts waiting in To approve
   and in "Finish it yourself". Either one above 0 comes first (Finish it yourself, then To
   approve), before the queue, the rule and the numbers.
3. **Too many buttons on a stop card.** Each "Finish it yourself" card shows one main step, the
   first of `cardActions`. "Open the page", "See what the browser saw", Pre-fill, the other steps
   and "I gave up" go under "Other options" (a `<details>`). Pre-fill shows only once the
   extension can work: `GET /handoffs` says `extensionReady` (the API has an extension key set,
   `NORTHSTAR_EXTENSION_TOKEN_SHA256`; a yes or no only). Without it there is no Pre-fill.
4. **The same stop worded three ways.** A stop that opens a "Finish it yourself" card gets one
   line about why, in the card's own words (`handoff.opened`, `packages/domain` `feed.ts`, the
   same words as the card's `REASONS`), with no site or vendor name. The submission's own
   `apply_submission.needs_human` line is left out of the feed and timelines when its reason
   opens a card (`HANDOFF_REASONS`). It stays for a stop with no card (`status_conflict`). The
   status move's line stays: it says where the application stands, not why.
5. **A perfect fit with unknowns.** When a job's why says its title, pay or place couldn't be
   checked, its fit reads "Fit 100 out of 100 on what Northstar could check · 2 things it
   couldn't check" (`fitWords` with the why, on Jobs and the job's page).
6. **Odd risk wording.** A form Northstar hasn't sent before (`new_form`) isn't low risk: medium,
   in the "Check these first" group, so it's never in a low-risk group approve.

No migration. No new event or table.

## Tests

One failing test for each item:

- `account.test.ts` (1)
- `results.test.ts` (2)
- `handoffs.test.ts` (3)
- `packages/domain` `feed.test.ts` (4)
- `packages/db` feed and timeline tests (4)
- `jobs.test.ts` (5)
- `approval-needs.test.ts` (6)
