# NS-339: Every "needs you" says what it needs and where to give it

Status: draft (slice 1)
Requirements: UX-013, UX-014, UX-020, APPLY-006
Rules that apply: `.claude/rules/web.md` (plain words, readability, `needsLinks`, `safeHref`),
`.claude/rules/api.md`, ADR-0003 (no scraping; Paul applies on the site himself)

## Why
Paul, testing the beta (2026-12-03): "Application status changed to 'needs you', but there's
nothing for me to do. It doesn't state what it needs from me explicitly, nor does it show, tell or
direct me where to provide what it needs." Unanswered questions got a page in NS-341 (#663). This
slice gives every other reason a sentence and a way forward.

## Behavior
On an application's page, while its step is "Needs you":
- Each known reason code has one plain sentence saying what Northstar needs, and a button that
  goes where Paul provides it:
  - contact details, phone, resume and common form answers: their Settings pages (as today);
  - a question with no saved answer: the application's answers page (NS-341);
  - a job site Northstar can't fill (`no_ats_source`, `no_form`), a file the form asks for
    (`file_upload`), a cover letter (`cover_letter`) and a required box the general filler couldn't
    fill (`unmapped_required`, agent 3's producer): "Apply on the job site yourself", the job's own
    link (https only, a new tab).
  - `inputs_changed` (a round whose inputs changed): says Northstar will try again by itself.
- A stop whose codes are all unknown says "Northstar needs something from you" and links to Status.
- The API's `GET /applications/timeline` adds `jobLink`: the job's apply link, else its posting
  link, https only, else null. `unmapped_required` joins `NEEDS_CODES`.

## Acceptance criteria
- [ ] A test per reason code: its sentence and its destination (`apps/web/src/progress.test.ts`).
- [ ] Without a job link, a job-site need still says what to do and offers no broken button.
- [ ] An unknown code never shows raw and still gives a link (Status).
- [ ] `GET /applications/timeline` gives `jobLink` only for https; a failed read leaves it null
      and the timeline still answers.
- [ ] The plain-words, readability, phone and state tests pass over the page.

## Failure modes
- The job link read fails: `jobLink` is null, the sentence still says to apply on the job site.
- A link that isn't https: null (the web also checks with `safeHref`).

## Observability
Read-only; no events. The `api.request` span as for every endpoint.

## Out of scope (later slices)
- Today's "Up next" and To approve counting these (slice 2).
- "I applied" for an application still being prepared: `queued` can't move to `submitted` in the
  state machine (`docs/requirements/03-auto-apply.md`), so that needs Paul's decision.
- Handoffs and dead letters already have their own cards and buttons.

## Open questions
- Whether "I applied" should be a new status move from `queued`/`package_ready` (asked separately).
