# NS-488: Send SmartRecruiters jobs to the extension Copilot

Status: implemented
Requirements: APPLY-001, SRC-012, NFR-SEC-004
Rules that apply: ADR-0078 (headless sending on four job sites), ADR-0048 (by-hand fill),
ADR-0051 (`fillAt`), ADR-0003 (no evasion), `.claude/rules/ticket-rules.md`

## Why
Since NS-477 SmartRecruiters jobs can't be prepared at all: its ATS source has no page the
general filler opens, so the queue leaves them out. Its one-click application flow shows
DataDome's bot check, so Northstar never sends there headless (ADR-0003). Paul chose on
2026-12-17 to route these jobs to the Copilot, where he opens the posting and presses Submit
himself. The application page sits on a separate one-click URL that was never recorded, so
Paul chose "Route now, no fill": the extension's fill is not offered on SmartRecruiters until
he pastes one apply-page URL and a later slice pins its path.

## Behavior
- A job whose every ATS source is SmartRecruiters and names one and the same posting
  (`https://jobs.smartrecruiters.com/<Company>/<numericId>[-slug]`, or `careers.` on the same
  shape, with the source's posting id matching) is `by_hand` at that posting's canonical URL
  (`https://jobs.smartrecruiters.com/<Company>/<id>`). Two postings, or a SmartRecruiters
  source mixed with another ATS, stays unpreparable.
- The package step stops it at `apply_by_hand` with the resume and answers ready and
  "I applied", as for any Copilot page.
- `copilotFillAt` returns null on SmartRecruiters' hosts, so no by-hand grant gives a fill
  target there (`readByHandTarget` gives `site: null`, `fillAt: null`).
- No screen says the extension fills a SmartRecruiters job: Jobs' "You'll press Submit; the
  extension fills it." and the pipeline page's `copilot` line need a page the extension may
  fill (`copilotFillAt` not null). The application page doesn't offer "Fill the form with the
  extension" there either: the timeline's `noFill` (db → API → web `offersFill`) hides it.
- With the freeze lifted (tests only), nothing changes for SmartRecruiters: there is still no
  headless path, so it is unpreparable.

## Acceptance criteria
- [x] `preparable.test.ts`: a SmartRecruiters posting is `by_hand` at its canonical URL; two
  postings, a mismatched posting id, a non-posting URL, or a mixed ATS job are null.
- [x] `copilotFillAt` is null for `jobs.smartrecruiters.com` and `careers.smartrecruiters.com`.
- [x] db: `readPressSubmitJobs` leaves a SmartRecruiters job out; `readByHandTarget` gives no
  `fillAt`; the pipeline timeline's `copilot` is false for it.
- [x] api: the timeline passes `noFill`; web: `offersFill` hides the fill on such a page.
- [x] `/verify` passes in domain, db, pipeline, api, web.

## Failure modes
Nothing new is fetched or opened. A source Northstar can't read as one posting leaves the job
unpreparable, as today.

## Observability
Unchanged: the `apply_by_hand` stop's existing events and spans.

## Out of scope
The extension fill on SmartRecruiters' one-click page (needs a recorded URL), any headless
SmartRecruiters path, migrations.

## Open questions
None: Paul answered both on 2026-12-17.
