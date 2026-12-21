# NS-601: Send on Greenhouse boards hands-off, including its emailed security code

Status: built (found and fixed while driving one job per site end to end, 2026-12-20)
Requirements: APPLY-004, APPLY-012, VER-001…006, INB-002, NFR-SEC-004
Rules that apply: ADR-0002, ADR-0003, ADR-0010, ADR-0040 (item 6), ADR-0088, ADR-0100,
`.claude/rules/gateways.md`, `.claude/rules/worker.md`, `.claude/rules/db.md`

## Why
Paul approves an application and expects a receipt email, with nothing more from him. On
Greenhouse's ordinary boards every send ended as "Finish it yourself". Each cause below holds for
every company on that site, not one posting.

## Behavior
- A Greenhouse form's phone country and current city are filled on every board that requires
  them, not only an embedded one. The city box is typed with the city's name alone and the row
  picked must still be the whole approved place, or one of its spellings.
- A Greenhouse box whose list never opened is typed into again, at most three more times.
- When Greenhouse answers the press with its emailed security code step, the gateway opens a mail
  window before the click, waits at most three minutes, types one clean 8-character code into the
  recorded boxes and presses the same Submit once more. Anything else leaves the page for Paul.
- Gmail's own Authentication-Results header may quote its envelope address and a DKIM signature
  prefix. Those two, when plain, no longer make the sender read as unverified.
- An HTML-only email's body keeps one line per block. A code marked as a heading or bold on the
  line after its announcement counts.
- A cover letter is drafted from a posting's description when it has no stored requirement lines.
- The phone's country is a stored answer (`phone_country`).
- Paul's choices: fit choices from 55, Ashby's daily limit 5, 15 cover letters a day, his
  sponsorship and work-authorization answers reused across wordings, a job site's receipt
  confirming the application it links to.
- The worker's terminal says where a form or a code wait stopped, in fixed words.

## Acceptance criteria
- [x] `greenhouse-form.test.ts`: an ordinary board gets both boxes when required, neither when not.
- [x] `combobox.test.ts`: a place's spelling is picked by equal words only; a list that opens on the
      second typing is picked as usual.
- [x] `form-email-code.test.ts`: the window's request, one clean code only, no wait when it can't
      open, the wait's limit, the order press → window → click → wait.
- [x] `prefilter.test.ts`: Gmail's two quoted values are read; six forged shapes read as nothing.
- [x] `gmail.test.ts`, `extract.test.ts`: one code from an HTML-only mail and from a marked line.
- [x] `cover-letter.test.ts`, `assemble.test.ts`, `country-eligibility.test.ts`,
      `mail-status.test.ts`, `launch.test.ts`: the rest.
- [ ] `greenhouse-board-boxes.test.ts` in a real Chromium (not run in the agent's sandbox).

## Failure modes
- No code email, a mail that can't be read safely, reads paused, or a second matching window:
  nothing is typed, Submit is not pressed again, the ending is the same handoff as before.
- A refused code: Greenhouse keeps the form; Submit is never pressed a third time.
- A header with any other quote, an odd quote or a backslash: the sender stays unverified.

## Observability
`[worker]` terminal lines from fixed codes: "Greenhouse code wait", "Greenhouse code step",
"Verification mail watch" (counts and status words), "Form stop" (the driver's own reason, plain
characters only). Never a code, sender, address, subject or window id.

## Out of scope
Hosted Lever (its check refuses the send). The card's wording for a send that stopped at the code
step. Jobs outside Paul's locations being queued.

## Open questions
- The code step's shape was read from the form page's script and proven by one real send, not
  from a saved recording.
- Reading a form's code with the read grant widens ADR-0040 item 6 beyond account steps. Paul chose
  it in chat (2026-12-20); it needs an ADR amendment he accepts.
