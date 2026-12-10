# NS-374: The general form filler end to end (#794 item 39, part 1)

Status: implemented
Requirements: APPLY-002, APPLY-006, RES-006, ADR-0034, ADR-0042
Rules that apply: `.claude/rules/worker.md`, `.claude/rules/gateways.md`, `.claude/rules/tests.md`

## Why

The general form filler sends applications to a company's own career site. Each part of it is
tested on its own, but nothing runs the whole path the way the beta test runs Greenhouse's. That
path is: a job found with no job-site source, the page read before approval, the package filed and
approved, then the submit through the real Apply Gateway and the real generic driver behind its
checking proxy.

## Behavior (test only)

`apps/worker/src/generic-submit-e2e.test.ts` drives one synthetic job through the worker's own
activities on PGlite, in the real Chromium:

- An RSS feed (the fake ATS's answer) lists one posting on `careers.example.com`. The board poll
  saves it, and scoring puts it in the queue band.
- The starter queues it, and the job pipeline tailors the resume. `preparePackage` answers
  `generic`, then the browser pool's `prepareGenericPackage` reads the page through
  `readGenericPage` and files it with the Gate.
- Paul approves it, the relay signals the run, and the submit activity drives `submitGeneric`.
- The career site is a stub on 127.0.0.1, reached through a browser route registered on the
  general filler's own context (`test/career-pages.ts`). `webRtcHeld`, the driver's guard and every
  check run as in the product. Only the host's DNS answer is a stand-in, like the fake ATS's
  `resolve`. The checking proxy is started but carries no traffic, since the route answers first:
  it may resolve and dial nothing, and the test shows it dialled nothing. Its own rules are tested
  by `generic-browser-e2e.test.ts` and its unit tests.

It shows that:

- the stub receives exactly one application, with the contact details, the factual answer and
  the resume;
- a repeated submit sends nothing more;
- the ending is the `no_confirmation` handoff (no site's confirmation is recognised but Ashby's),
  never `submitted`;
- every request the driver's guard let through went to the career site;
- a form that asks a new required question after approval is `form_changed`, with nothing typed or
  sent.

In CI a missing browser fails the test, as in the beta test.

## Out of scope

Feeds and HN through scoring on their own, the same-company hold and the caps (later parts of
item 39), Oracle (agent 7), and Lever, Ashby or SmartRecruiters submits.
