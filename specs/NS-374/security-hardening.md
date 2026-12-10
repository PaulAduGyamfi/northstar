# NS-374: hardening from the 2026-12-10 security pass

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), a follow-up to the security pass over the
day's merges (#905, #915, #916, #917, #923, #925, #927, #928, #933)
Requirements: ADR-0002 (the Gate decides from storage), ADR-0004 (no fabrication), NFR-SEC-004
(untrusted text is data), ADR-0039 item 1 (Paul sees what approving does)
Rules that apply: ADR-0016, AGENTS.md (plain words on screen, `readability.ts`)

## Why
The pass found nothing critical. It noted four things the orchestrator asked to close:

1. **The Greenhouse Gate takes an own answer on the producer's word.** On a Greenhouse package,
   a field filled from Paul's approved answer for this application (`this_application`, #917) is
   counted `new`, but the Gate never reads it again from storage. The general filler's Gate does
   (`resolves`, `readFieldAnswers`). It is safe today, since `new` always waits for Paul, but the two
   Gates should check the same thing.
2. **Own-words drafts don't skip negated questions on Greenhouse.** `draftableQuestions` refuses
   disguised labels but not negated ones ("Why would you not…"); `genericDraftable` refuses both.
3. **The Oracle card doesn't say the street leaves for a suggestion service.** Typing Address
   Line 1 lets Oracle's own page send it to its address suggestions, as when Paul types it himself.
4. **The Oracle card doesn't say approving signs a statement.** Northstar signs the site's
   e-signature statement with Paul's name. The card shows the name, never what it attests.

## Behavior
1. **Own answers verified.** The producer names each field it filled from an own answer
   (`ownAnswers`: field name and answer id), and `requestPackageApproval` checks each against
   `readFieldAnswers`:
   - the field is a text box of the stored form;
   - the stored answer is that field's own, with that id;
   - its question is exactly what the stored label asks (`askedAs`);
   - the value is its text with only `{company}` filled by a plain short name (`fill`).

   Anything else refuses the package (`ownAnswers`). A verified own answer still counts `new`, so
   no rule approves it. Paul's edit passes none, as for bank claims.
2. **Negated questions skipped.** `draftableQuestions` leaves out a negated question in the
   employer's own words, as `genericDraftable` does. The typed-answer page lists the same
   questions, so it doesn't offer one either.
3. **The street.** When an Oracle package lists an address part, its card adds: "Northstar types
   your street into the site's address box. The site's own address suggestions see it, as when
   you type it yourself."
4. **The statement.** An Oracle card with a signature adds that approving signs the site's
   e-signature statement with that name. The recordings don't hold the statement's words, so it
   says they are the site's own and can be read on the site before approving.
5. **The runbook.** Its Oracle section says the same two things.

## Acceptance criteria
- [ ] A Greenhouse package with a stored, matching own answer is filed and counts `new` (test).
- [ ] A claimed own answer whose text, question, id or field doesn't match storage is refused (test).
- [ ] An own-words negated question isn't offered for drafting (test).
- [ ] The Oracle card says the street line with an address part and the statement line with a
      signature, and neither otherwise (test); the words pass the readability test.
- [ ] The runbook's Oracle section says both.

## Decisions made without Paul
- None yet: no migration, no dependency. The orchestrator relayed Paul's "give all agents my yes to
  everything that needs my approval" for this slice.
