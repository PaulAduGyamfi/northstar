# NS-393: Jobs Paul applies to himself: Google careers and Deloitte

Status: draft (plan sent to the orchestrator before building)
Requirements: APPLY-006 (human handoff), SRC-001, TLR-001
Rules that apply: ADR-0003 (no evasion, no sign-in on Paul's behalf), ADR-0002 (the Gate),
ADR-0029/ADR-0030 (pre-fill grant), ADR-0034 (the general form filler), `.claude/rules/gateways.md`,
`.claude/rules/worker.md`, `.claude/rules/web.md`, `.claude/rules/db.md`
Issue: #819 (agent-filed, `Parent: #794`)

## Why

Paul (2026-12-10) wants to apply to Google careers jobs, such as
`https://www.google.com/about/careers/applications/jobs/results/<id>-<slug>/`. Applying there needs
his Google sign-in, and Northstar never signs in to his Google account. Paul chose "Prepare, you
click": Northstar prepares everything, and Paul signs in and presses Submit himself. Deloitte
(`apply.deloitte.com`, Avature) refuses automated browsers with a 406, so Paul chose the same for
it. Goal: about a minute of Paul's time per job.

Today such a job reads as an ordinary careers page (`termsFor`: `careers-page`), so
`preparableKind` calls it `generic`. The queue spends a day's slot on it, and the pipeline opens it
in the general filler's browser, which can only fail.

## Behavior

The work comes in slices.

### Slice 1: never open these sites; prepare and say so (this PR)

- **`byHandSite(url)`** (`packages/domain`, plain code, no I/O) names a site Paul applies to
  himself: `google` for Google careers postings (`www.google.com` or `google.com` under
  `/about/careers/applications/`, plus `careers.google.com`), and `deloitte` for
  `apply.deloitte.com`. Hosts are matched exactly (https, default port, no credentials, a
  trailing dot read away), never by a substring.
- **The browser never opens them.** `termsFor` declares these hosts `user-session-capture`,
  Paul's own session, which already exists as a terms value. The general filler's `prohibited`
  check and the queue's `mayOpen` refuse anything but `public-feed` and `official-api`. So
  neither the read before approval nor a submission ever loads these pages. The worker binds
  that check today: `termsFor(...) === "prohibited"`.
- **`preparableKind` answers `by_hand`** for a job none of whose sources has an ATS and one of
  whose sources `byHandSite` names. It is checked before `generic`. The queue counts it as
  preparable, so a strong match is queued like any other.
- **The package step prepares, then stops for Paul.** For a `by_hand` job, `preparePackage`
  checks that Paul's contact details and the tailored PDF are stored (the pipeline tailors the
  resume first, as for every job). Then it records `package.needs_human` with the new code
  `apply_by_hand` (no form is read and no browser opens), keyed once per inputs as today. Missing
  contact or resume keeps today's codes (`no_contact`, `no_resume_file`).
- **The application page says what to do.** The API's `NEEDS_CODES` passes `apply_by_hand` on.
  The web words it (`STOP_SENTENCES`): "This site needs you to sign in, so you apply there
  yourself. Your resume for this job is ready." The page offers the posting's link (through
  `safeHref`, new tab), "Show the resume" for that job's tailored PDF, and a link to "Answers for
  application forms". Today's "Finish it yourself" counts it.

### Slice 2: "I applied" (later PR)

The application leaves `queued` once Paul says he applied. This needs either a state-machine move
or a by-hand handoff row. Both are a contract change: see the open questions.

### Slice 3: the extension fills by visible label (later PR)

On a by-hand site, the popup's "Fill this form" fills fields whose visible label it recognizes:
contact details, factual answers from Paul's settings, and banked answers matched to the
canonical question. It never submits, never fills a file field, and never runs on any other
site. No agent records anything behind the sign-in. The labels come from Paul's own page or from
the canonical wording.

## Acceptance criteria (slice 1)

- [ ] `byHandSite` names the Google careers and Deloitte URLs, and refuses look-alikes
      (`google.com.example.com`, `evilgoogle.com`, `http:`, another path on `www.google.com`,
      another port, credentials) (domain tests).
- [ ] `termsFor` declares them `user-session-capture`, and the general filler's host check
      refuses them (sources and worker tests).
- [ ] `preparableKind` answers `by_hand` for such a job, and still `greenhouse` when the job also
      has a Greenhouse source (domain tests).
- [ ] `preparePackage` for a by-hand job records `apply_by_hand` once, opens no browser, reads no
      form and files nothing with the Gate. Without contact or PDF it records those codes instead
      (pipeline tests).
- [ ] The worker's pipeline never hands a by-hand job to the `apply-browser` pool (worker test).
- [ ] The API passes `apply_by_hand` on, and the web's stop sentence passes the plain-words and
      readability tests. It links to the posting only through `safeHref` (api and web tests).

## Failure modes

- The site changes its URLs: the job reads as `generic` again, and the general filler's read then
  fails as `not_a_form` or `page_challenge`. Paul sees a needs-you line, and nothing is ever
  submitted without his approval. A test pins the URL shapes.
- No tailored PDF (tailoring refused): today's `no_resume_file` line.

## Observability

`package.needs_human` with reason `apply_by_hand` (codes and counts only); its feed line is the
existing one. The pipeline's spans gain no new attribute beyond the reason code.

## Out of scope

Signing in to Google or Deloitte, recording any page behind a sign-in, and pressing Submit.
Workday, Oracle and other account sites keep their own tickets (NS-322, NS-391).

## Open questions

1. Slice 2's "I applied" (for the orchestrator or Paul). Option A: allow `queued` → `submitted`
   by `user` only, with `submittedVia: "handoff"` and reason code `applied_by_hand`, through a new
   session route. That is a code-only state-machine change, like NS-322's `account_ready` move.
   Option B: a by-hand handoff row without a submission (`apply_handoff.submission_id` nullable, a
   migration), so the existing card and "I submitted it" work unchanged. I recommend A: no
   migration, and the card reads by-hand applications from `GET /applications`.
2. Slice 3: does filling Paul's own signed-in form need a Gate approval first? Paul presses Submit
   himself, so nothing goes out without him. But the extension would read his details with a
   one-time code, as Pre-fill does, and Pre-fill today requires an approved package (ADR-0029).
   Proposed: a by-hand code grants contact, settings answers and banked answers only, never a
   draft, with the same 2-minute single-use grant. That amends ADR-0029, so it needs a new ADR
   that Paul accepts.
