# NS-361: Handoffs name the exact fields still needed

Status: in progress
Requirements: APPLY-006, APPLY-002, UX-020, DSH-006
Rules that apply: ADR-0002, ADR-0003, ADR-0012, `.claude/rules/db.md`, `.claude/rules/web.md`
Parent: #493 (builds on #709 and #710)

## Why
The Apply Gateway can open a job's form, find required fields that the approved package doesn't
fill (the form gained a question after the package was built), and stop with `unmapped_required`.
Today that stop opens no handoff at all: the application shows "Needs your hands", but nothing on
Today or on the application's page says which fields, or gives a link to finish. Paul should see
the exact questions the form still needs, and a way to finish it in about 30 seconds.

## Behavior
- When the gateway stops on `unmapped_required`, it passes the missing fields' names to
  `recordNeedsHuman`. The `apply_submission.needs_human` event stores them as `missingFields`:
  form names only, at most 20, each at most 200 characters, with no control characters. Never a
  value.
- A handoff now opens for `unmapped_required` too, alongside the four challenges. Paul finishes
  it by hand at the apply link, with the existing "I submitted it" and "I gave up" buttons and the
  pre-fill code for a known job site. Push stays challenge-only: the notifier already skips any
  other reason.
- `readHandoffMissingFields` (`packages/db`, read-only) gives each open handoff's missing fields.
  Each field is named by its label from the job's newest stored form (`job_form`), and the rest are
  counted as unnamed.
- `GET /handoffs` adds an optional `missing: { labels, others }` to an `unmapped_required` item
  only (optional, so a challenge's answer is unchanged). Labels go through `postingText` and are
  cut to fit the answer's size by whole characters; at most 10 are shown, in the form's order,
  and the rest are counted in `others`.
- The push notifier's reader (`readHandoffsToNotify`) lists challenges only, before its limit, so
  open handoffs for required fields (never pushed) can't hold back a challenge's push.
- The feed's `handoff.opened` line says "a required question it can't answer" for one.
- The handoff card on Today and on the application's page lists them: "It still needs: …". It
  says Northstar has no saved answer for them and links to Settings → "Answers for application
  forms" so the same question goes faster next time. The link to open the site and the pre-fill
  code stay as they are.

## Acceptance criteria
- [ ] The gateway records the missing field names on an `unmapped_required` stop, and nothing on
      any other reason.
- [ ] An `unmapped_required` stop with an apply URL opens one handoff; other non-challenge
      reasons still open none.
- [ ] The read names each field by its stored form's label and counts the rest; another
      candidate's handoff gives nothing.
- [ ] `GET /handoffs` passes labels through `postingText`, at most 10, never a value or a field
      name, and a label of many emoji never fails the list.
- [ ] Twenty or more open handoffs for required fields never hold back a challenge's push.
- [ ] The card lists the labels and links to the answers settings; with no names it says how many.

## Failure modes
- A failed read of missing fields drops `missing` to null. The card shows its general reason, as
  before.
- No stored form (Lever, Ashby): every field is counted as unnamed.
- A field name the event would refuse (too long, control characters) is dropped from the event,
  never failing the stop.

## Observability
The existing `apply_submission.needs_human` event (now with `missingFields`), and the
`handoff.opened` event and feed line. The read's span carries counts only.

## Out of scope
- Pushing an `unmapped_required` handoff.
- Filling a missing field from Paul's settings automatically.
- Generic-filler stops, which stop before sending (`package.needs_human`, NS-339).

## Open questions
None.
