# NS-393: Jobs Paul applies to himself: Google careers and Deloitte

Status: slice 1 merged (#850); slice 2 built; slice 3 is NS-402 (agent 9)
Requirements: APPLY-006 (human handoff), SRC-001, TLR-001
Rules that apply: ADR-0003 (no evasion, no sign-in on Paul's behalf), ADR-0002 (the Gate),
ADR-0048 (Accepted: pre-fill on these sites, slice 3),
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
  himself (`BY_HAND_REASON` is its stop code): `google` for Google careers postings (`www.google.com` or `google.com` under
  `/about/careers/applications/`, plus `careers.google.com`), and `deloitte` for
  `apply.deloitte.com`. Hosts are matched exactly (https, default port, no credentials, a
  trailing dot read away), never by a substring.
- **The browser never opens them.** `genericApplyUrlOf` never names a by-hand page, so the
  general filler's read and submission are never asked to open one. The general driver also
  refuses every by-hand host (`byHandHost`, which covers all of Google's and Deloitte's apply
  hosts whatever the path) before anything loads, whatever its ports say. `termsFor` is unchanged:
  every caller only checks `prohibited`, and reading the public posting once when Paul adds the
  job involves no sign-in. This holds for the page itself (the main frame). Another site's page
  may still load a resource from these hosts, such as Google's reCAPTCHA, in the browser's fresh
  context with no cookies, so nothing there can sign in to Paul's account.
- **`preparableKind` answers `by_hand`** for a job none of whose sources has an ATS and one of
  whose sources `byHandSite` names. It is checked before `generic`. The queue counts it as
  preparable, so a strong match is queued like any other.
- **The package step prepares, then stops for Paul.** For a `by_hand` job, `preparePackage`
  checks that Paul's contact details and the tailored PDF are stored (the pipeline tailors the
  resume first, as for every job). Then it records `package.needs_human` with the new code
  `apply_by_hand` (no form is read and no browser opens), keyed once per inputs as today. Missing
  contact or resume keeps today's codes (`no_contact`, `no_resume_file`).
- **The application page says what to do.** The API's `NEEDS_CODES` passes `apply_by_hand` on.
  The web words it (`STOP_SENTENCES`): "This job site needs you to sign in, so you apply there
  yourself." The page links to the by-hand site's own posting (`applyByHandLink`: the timeline's
  `byHandUrl`, the source `byHandUrlOf` names, never the job's own link, which may be a feed's;
  through `safeHref`, new tab, no opener or referrer) and to "See your saved answers".
  Downloading this job's tailored resume needs a new read route, so it moves to slice 2.

### Slice 2: the resume and "I applied" (decision 1, option A)

- **The move.** The state machine allows `queued` → `submitted`. `transitionApplication` allows
  it only by `user`, with reason code `applied_by_hand` and `submittedVia: "handoff"`
  (`NotAppliedByHand` otherwise). In the move's own transaction, the application's newest
  status move or package stop must be the `apply_by_hand` stop (`stoppedForHand`, the progress
  reader's rule). So a queued application Northstar is still preparing never skips the Gate and
  the Apply Gateway.
- **"I applied".** `markAppliedByHand` (`packages/db`, `by-hand-write.ts`) makes that move under
  one key per application (`appliedByHandKey`), so a second press replays the first. It answers
  `NotWaiting` or `NotFound`, never telling another candidate's application apart from a missing
  one. The feed already reads a handoff submission as "You sent the application yourself", and
  INB-007 counts it as Paul's own.
- **The resume.** `readApplicationResumePdf` gives the job's newest tailored PDF (read-only, the
  candidate's own).
- **The API** (session only, `apps/api/src/by-hand.ts`): `POST /applications/applied-by-hand`
  (`submitted`, `409 not_waiting`, `404 not_found`, `503 unavailable`) and
  `GET /applications/by-hand-resume`. The resume answers the PDF and the name it goes out under
  (`resumeFileName` from Paul's stored contact, the one the Apply Gateway uploads, else
  `resume.pdf`).
- **The page.** On an application with the `apply_by_hand` stop, "Download your resume for this
  job" and "I applied" (`app/pipeline/[id]/by-hand-actions.tsx`, words in `src/by-hand.ts`). The
  file is saved from a `blob:` URL made and revoked at once, and only when its bytes start as a
  PDF (`pdfBytes`).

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
- [ ] The general driver refuses every by-hand host before loading, with every port saying yes,
      and `genericApplyUrlOf` never names a by-hand page (gateways and domain tests).
- [ ] `preparableKind` answers `by_hand` for such a job, and still `greenhouse` when the job also
      has a Greenhouse source (domain tests).
- [ ] `preparePackage` for a by-hand job records `apply_by_hand` once, opens no browser, reads no
      form and files nothing with the Gate. Without contact or PDF it records those codes instead
      (pipeline tests).
- [ ] The queue keeps a by-hand job, even where its `mayOpen` would refuse the page (db test).
- [ ] The API passes `apply_by_hand` on, and the web's stop sentence passes the plain-words and
      readability tests. It links to the job site only through `safeHref` (api and web tests).

## Acceptance criteria (slice 2)

- [ ] Paul's "I applied" on an `apply_by_hand` stop moves the application `queued` → `submitted`
      as his handoff, and a second press replays the first (db tests).
- [ ] The move is refused for anyone but Paul, without its reason code, as anything but a
      handoff, for a queued application still being prepared, for another stop, and when a newer
      stop or a status move followed the by-hand one (db tests).
- [ ] Another candidate's application answers `NotFound`, never `NotWaiting` (db test).
- [ ] The API answers `submitted`, `409 not_waiting`, `404 not_found` and `503 unavailable`, and the
      resume route the PDF with its file name (`resume.pdf` without contact details), `404` and
      `503` (api tests).
- [ ] The page saves only bytes that start as a PDF (`pdfBytes`), and its words pass the
      plain-words and readability tests (web tests).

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

## Decisions

1. **Slice 2's "I applied"** (the orchestrator, 2026-12-10, under Paul's delegation): option A. Allow
   `queued` → `submitted` by `user` only, with `submittedVia: "handoff"` and reason code
   `applied_by_hand`, through a new session route. This is a code-only state-machine change, like
   NS-322's `account_ready` move, with no migration. It is recorded under "Decisions made without
   Paul".
2. **Slice 3's extension fill** (the orchestrator, 2026-12-10): ADR-0048 (Accepted by Paul on 2026-12-10) amends ADR-0029
   and ADR-0030. A by-hand grant gives only contact details, settings answers and banked answers,
   never a draft, with the same single-use 2-minute grant, and Paul always presses Submit. Slice 3
   is unblocked.

## Open questions

- A job that has both a by-hand posting and an ordinary careers page is by-hand today, so the
  general filler never fills it. Is that what Paul wants?
