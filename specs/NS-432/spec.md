# NS-432: one meaning per word, one main button per card, honest fit scores

Parent: #794 (Paul's audit, 2026-12-10, agent 3's first-hour walk). Issue #1024. Requirements:
UX-014 (every score has a why), UX-020 (one vocabulary), the plain-words rules (NS-292, NS-328).

## Items and fixes

1. **"Sending applications" means three things.** Account's row for "Send applications for me"
   reads "Sending without asking" (`AGENT_ROWS`, `apps/web/src/account.ts`). "Sending
   applications" stays the `auto_apply` switch's name only. The lines about the sending setting
   (`waiting-to-send.ts`, `progress.ts`, `health.ts`'s browser lines) name it "Send applications
   you approved".
2. **The wrong next step in "Your results".** `resultsNext` takes the counts waiting in To approve
   and in "Finish it yourself". Either one above 0 comes first (Finish it yourself, then To
   approve), before the queue, the rule and the numbers.
3. **Too many buttons on a stop card.** Each "Finish it yourself" card shows one main step, the
   first of `cardActions` (`splitActions`). The other steps, "Open the page", "See what the
   browser saw", Pre-fill and "I gave up" go under "Other options" (a `<details>`), with two
   exceptions (`cardSteps`). A card that may have gone out keeps every step in view, because
   folding "Mark as sent" would leave the step that can send twice as the only one shown. A
   card whose page changed keeps the pages to check in view, since its lead sends Paul there.
   Pre-fill shows only once the extension can work: `GET /handoffs` says `extensionReady` (the
   API has an extension key set, `NORTHSTAR_EXTENSION_TOKEN_SHA256`; a yes or no only), and
   `handoffCards` takes it as a required argument on every page. Without it there is no Pre-fill.
   On Activity and Review, keep the employer, role, available fit grade and immediate question or
   next step together (UX-010, APPLY-006). Show the required questions and the retry beside the
   answer action. Keep a single duplicate warning, checks and both outcomes visible if sending
   may have happened. The job-specific “Other options” button opens retry details, extension tools
   and less frequent actions. Opening that panel never starts a retry. Canceling a retry returns
   keyboard focus to the decision. When there is no receipt, group the site and the browser
   preview ahead of “Mark as sent” and “Prepare again”. Link both decisions to the duplicate
   warning for screen readers. Preparing again still requires a separate confirmation (NS-420).
4. **The same stop worded three ways.** A stop gets one line about why, in the card's own words
   with no site or vendor name. That line is `apply_submission.needs_human` ("Finish it yourself:
   a check that you're a person"; `HANDOFF_STOP_WORDS` in `packages/domain` `feed.ts`, the same
   words as the card's `REASONS`). The handoff's own `handoff.opened` line repeats it with no job
   name, so the feed and timelines leave it out (`FEED_HIDDEN_TYPES`). `recordNeedsHuman` writes
   both in one transaction, so hiding it never loses a stop. The run inspector still shows it. The
   push for a stop uses the same words (`pushWords`, `sw.js`).
5. **A perfect fit with unknowns.** When a job's why says its title, pay or place couldn't be
   checked, its fit reads "Fit 100 on what Northstar could check, 2 unknown" (`fitWords` with the
   why, on Jobs and the job's page).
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
