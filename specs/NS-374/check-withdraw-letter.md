# NS-374 (#794): a letter when the posting check can't withdraw

From the "sends once, approves once" audit of 2026-12-10 (M2).

## Problem

The worker's hourly posting check (`postingCheckWorkflow`, `checkPostings`) runs `checkPass`. Its
last step, `withdrawClosedApplications`, moves a closed job's application that hasn't gone out to
`withdrawn` and closes its open request in To approve. When that step throws, `checkPass` answers
`withdrawn: null`. When some applications or requests can't be moved, it answers
`withdrawFailed > 0`. Either way the pass succeeds, and the only trace is the span
(`northstar.posting_check.withdrawn = -1`).

Nothing is sent twice: the Apply Gateway refuses a closed posting (`PostingClosed`) before it
claims. But Paul keeps seeing a closed job's request in To approve with no word why, and a step
that fails every hour is never named under "Needs your attention".

## Change

- After a pass that read postings, `checkPostings` records one `jobs.check` dead letter a UTC day,
  reason `withdraw_failed`, attempts 1, key `jobs.check:<candidate>:withdraw_failed:<day>`, when
  `withdrawn` is null or `withdrawFailed` is above 0. This is the board poll's once-a-day step
  letter (`stepLetter`).
- It is best effort: a letter that can't be stored is logged by its error's class
  (`onLetterError`) and never fails the pass, because the postings were read. The next failing pass
  tries again.
- `postingCheckLetter` takes an optional `withdraw` flag. The web app words the reason
  ("taking applications for closed jobs out of your queue failed").
- No migration, no workflow change. The letter is recorded inside the activity, so there is no
  `patched` and no history change.

## Tests

`posting-check.test.ts`:
- a pass with `withdrawn: null` records the day's letter and still answers its counts;
- `withdrawFailed > 0` records the same day's key on each pass, and the store keeps one;
- a clean pass records nothing;
- a letter that can't be stored still answers the pass, naming only the error's class;
- the letter's fields.
