# NS-562: Show the job site's answer on the application's page

Status: draft (waiting for Paul's approval of the plan, and of ADR-0094)
Issue: #1427 (`agent-filed`, Parent: #794)
Requirements: APPLY-006, APPLY-008, OBS-001
Rules that apply: ADR-0059, ADR-0088 (`verdictFor`), ADR-0094 (Proposed: an agent can't accept it;
Paul does), `.claude/rules/gateways.md` (NS-529, NS-549, NS-553, NS-569, NS-575)

## Why
After an unclear send on Ashby or hosted Lever, the application's page looks the same whether the
job site refused the application or took it. NS-553 prints the site's answer in the `pnpm start`
terminal; this puts the same answer, in fixed words, on the application's page.

## Behavior
1. **One fixed code per stop.** `packages/domain` gains `SITE_ANSWERS`, a const list of codes, and
   nothing else (no words). The general filler's browser driver (`generic-browser.ts`, `launch.ts`)
   turns what it already observes after the press into one code through a pure function:
   - Lever, form went out: `lever_receipt_address`, `lever_other_address`, `lever_form_again`,
     `lever_no_answer_yet`, `lever_sent_unread`.
   - Lever, form not seen going out: `lever_guard_refused`, `lever_check_answered`,
     `lever_check_unanswered`, `lever_check_never_asked`, `lever_not_sent_unread`.
   - Ashby: `ashby_refused`, `ashby_error`, `ashby_form_returned`, `ashby_success_reported`,
     `ashby_no_application_seen`, `ashby_no_answer_seen`, `ashby_unread`.
   No status number, URL, header, body or page text is kept (ADR-0094 item 2; the terminal's
   "(status N)" stays terminal-only).
2. **Beside the trace, outside the verdict.** The driver gives the code through an optional
   `siteAnswer()` method, like `pageProblem()`. It never enters `GenericPageState` or `verdictFor`
   (ADR-0088). `driveGeneric` puts it on its `handoff` result, beside the diagnostic trace.
3. **In the existing stop event.** `recordNeedsHuman` takes it as one more optional argument and
   writes it as `siteAnswer` in the `apply_submission.needs_human` payload. The payload is a `jsonb`
   column with no check on its keys, and `DomainEvent` doesn't check payload keys, so **this needs
   no new table, column or migration**. Every other caller passes nothing and writes nothing new.
4. **Read back as a code.** `readApplicationStops` also reads that event's `siteAnswer` for the
   stop's submission. The API's `SubmissionStop` (`GET /applications/timeline`) returns it only when
   it is on the list; anything else becomes `unreadable`. A stop with none returns none.
5. **Words on the page.** The application's page (`apps/web/app/pipeline/[id]`) maps each code to
   fixed words, beside the stop it belongs to, followed by "This isn't proof: look for a receipt or
   email before applying again." The words say what Northstar saw ("didn't see the form go out"),
   never what didn't happen. `unreadable` reads "The site's answer couldn't be read." An older
   application, or a stop with no answer, shows nothing new.
6. **It decides nothing.** The verdict, the handoff, Status and retries never read the code.

## Acceptance criteria
- [ ] Each code has its words on the page, and an unknown code reads "couldn't be read" (web test).
- [ ] The observations map to the right code, each case (gateways test of the pure function).
- [ ] No URL, status, body or page text reaches the event: a send whose page holds such text
      writes only a listed code (db/gateways test).
- [ ] The verdict, the handoff, Status and retries are the same for every code (gateways test
      over all codes, and none).
- [ ] The API returns a listed code, `unreadable` for anything else, nothing when absent (api test).
- [ ] `/verify` green in domain, db, gateways, api, web and worker.

## Failure modes
- The driver can't read the answer: the code is the matching `*_unread`, never a guess.
- An old event, or a payload written by an older build: no code, nothing new on the page.
- A forged or unknown value in the payload: `unreadable` at the API, "couldn't be read" on the page.

## Observability
The `apply_submission.needs_human` payload gains an optional `siteAnswer` code. The feed line is
unchanged. No new span or log.

## Out of scope
Acting on the answer, any new retry, changing the terminal line, Greenhouse's deterministic path.

## Open questions
- ADR-0094 is Proposed. Paul's acceptance is needed before merge (ADR-0016 item 6).
