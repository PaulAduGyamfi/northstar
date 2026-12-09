# NS-357: Permanent errors stop retrying and become visible

Status: done (slices 1–4 merged in #754, #759, #763 and #768, the Temporal-server test in #773; then the breaker follow-up)
Issue: #719 (agent-filed, Parent: #493)
Requirements: RES-007 (dead letters), RES-006 (safe retries), OBS-001
Rules that apply: ADR-0007, `.claude/rules/worker.md`, `.claude/rules/web.md`

## Why
Workflows mark only `InvalidInput`, `NotApproved` and `PipelineStopped` as non-retryable. A
permanent upstream answer is thrown as retryable and tried again with backoff, even though the
same request gets the same answer. Examples: Google refusing a request with 400, 401, a
non-rate-limit 403 or 404, or Claude refusing a request with 400. Only after every attempt does a
generic "none of the tries worked" letter appear. Paul waits longer, and the letter doesn't say
that trying again won't help.

## Behavior
**Slice 1: the permanent kind and the Google reads.**
- `packages/inbox` marks a Google read's error as a refusal when Google answered that the request
  is wrong: a 400, 404 or a 403 that isn't a rate limit, never a fault. A 401 stays retryable: the
  next try swaps the grant for a fresh access token. Other answers the shared GET doesn't retry
  (408, 409, 410, redirects) stay retryable too. `isGoogleRefusal` tells a
  caller so, beside the existing fault marking.
- The worker has one permanent error type, `PermanentFailure`, in `src/permanent.ts`.
  `permanentReason(error)` gives a fixed code for an error that won't change on a retry, else
  null:
  - `google_refused` for a Google refusal;
  - `model_refused` for an `LlmTransportError` that isn't retryable.
- The Google reads activity throws a Google refusal as `ApplicationFailure.nonRetryable` of that
  type, so Temporal tries it once. A Claude refusal stays retryable there: the letter names Google,
  so it waits for its own words in a later slice. The workflow lists the type as non-retryable too.
- The workflow turns that failure into one letter per run, `<what>_refused` (one attempt).
  "Needs your attention" words it as Google refusing the read, so trying again won't help, and
  points Paul to Gmail and Calendar in Settings.

**Slice 2: the job pipeline's form read.** A 4xx from Greenhouse already reads as an unreadable
form, never retried. What is still retried for about 90 minutes is the safe fetcher refusing
Greenhouse's answer, which every try gets again: too big a page, or too many redirects.
- `FetchRefused` (`packages/sources`) carries a fixed `code` (`invalid_link`, `not_https`,
  `prohibited`, `credentials`, `ip_literal`, `not_found`, `private_address`, `too_large`,
  `too_many_redirects`), and `isPermanentRefusal` says whether a retry gets the same refusal:
  every code but `not_found` and `private_address`, since DNS can change.
- `permanentReason` names it `fetch_refused`.
- `readJobForm` takes it as Greenhouse answering: its breaker hears success (as `atsAnswered`
  already counts a found board's refusal), and the form reads as `unreadable` at once. The run
  goes on, and the package step's existing `package.needs_human` (`no_form`) is the visible line,
  so no new words or letter are needed.
- A `not_found` or `private_address` refusal still counts against the form read's breaker and is
  retried, unlike `atsAnswered`, which counts every refusal as the ATS answering for a found board.
  On purpose: the form host is fixed, so a lookup failure there is more likely our DNS than one
  stale board's name. Don't align the two without deciding that again.

**Slice 3: answer drafts.** A draft call that throws stops drafting for the run with no letter
(`stoppedBy: "failed"`), so a question Claude refuses every time was asked again on every later
run, unseen.
- `AnswerDrafterPorts` (`packages/pipeline`) gains an optional `isRefusal`. A thrown error it
  names gives up on that question (`model_refused`, counted under `needsHuman`) and stops the run
  (`stoppedBy: "refused"`): a refusal caused by what every request shares (the evidence, a bug in
  how it is built) then costs one letter a run, not one per question. Any other error still stops
  the run with no letter, as before.
- The worker binds it to `isRequestRefusal` (`src/permanent.ts`): a non-retryable
  `LlmTransportError` of 400, 413 or 422, which the same request gets again. 401, 403 and 404 are
  the key or the model, the same for every question, so they still stop drafting.
- The worker's existing step turns it into a `pipeline.answer_draft` letter, passed over until
  Paul retries it. "Needs your attention" words it: "the AI said no to drafting this answer, so
  trying again won't help".

**Slice 4: the board poll.** A board read that fails backs off and is quarantined after
`QUARANTINE_AFTER` (5) failures. A board that is gone answers the same on every poll, so it took
hours of backoff before Paul saw it.
- `boardGone` (`packages/sources`, `boards/types.ts`): a `BoardUnavailable` with status 404 or
  410, or a permanent `FetchRefused` (`isPermanentRefusal`). No answer, 429, 5xx, an unknown shape
  and a name that doesn't resolve now are not gone.
- `pollDue` passes it to `nextState`, which quarantines such a board on its second failure in a
  row (`GONE_QUARANTINE_AFTER`, 2) instead of its fifth: one stray 404 (a deploy, a CDN blip) still
  heals after one backoff, as posting liveness wants two closed answers. The HN thread is never
  gone: its 404 is Algolia's search, not a board that left. Status and Companies to watch already show a quarantined
  board, with Try again. The `source.poll` span gains `source.gone`.
- A feed's error status now travels on its `BoardUnavailable` (`feed.ts`), as the ATS readers'
  already does.
- The breaker is unchanged: Paul's own gone board still counts against `source:<ats>`, as an
  NS-330 test pins; a found board's doesn't. Whether one gone board of Paul's should count toward
  pausing all his boards on that ATS is Paul's call (#719 follow-up). Paul decided on 2026-12-09:
  "Stop counting it" (the breaker follow-up below).
- Companies to watch said "stopped after several tries", no longer true after one; it now says
  "stopped checking because its checks didn't work", and so does Status.

**Breaker follow-up (Paul, 2026-12-09, "Stop counting it"):** a board `boardGone` names (a 404
or 410, or a permanent safe-fetcher refusal; never the HN thread) reports `{ ok: true }` to its
breaker, Paul's own too, as a found board's already did: one board that left says nothing about the
ATS, and five in a row would pause every board on it. A failure that may pass (no answer, 429, 5xx)
still counts. The NS-330 test's expectation changes with Paul's decision; a new test pins that a
503 on Paul's own board still counts.

**Last:** a Temporal-server test of the Google reads workflow's refused letter (`temporal.test.ts`):
the real bundle and the real activity over fake ports, a Gmail reader's 404 every run. Test only.

## Acceptance criteria
- [x] A Google refusal is marked, a fault isn't (tests).
- [x] `permanentReason` names the two kinds and nothing else (tests).
- [x] The activity throws a non-retryable `PermanentFailure` for a Google refusal and still a
      retryable one otherwise, a Claude refusal included (tests).
- [x] The workflow records `<what>_refused`: its pieces are unit-tested (`isPermanentFailure`, the
      key, the activity's letter), and `temporal.test.ts` runs the workflow on Temporal's test
      server: one try, one `refused` letter keyed by the run.
- [x] The words exist and pass the plain-words and readability tests.
- [x] AGENTS.md and the worker rule describe it.
- [x] Slice 2: each refusal carries its code, and only `not_found` and `private_address` aren't
      permanent (tests).
- [x] Slice 2: the form read takes a permanent refusal as unreadable with a breaker success, and
      still retries a `not_found` one against the breaker (tests).
- [x] Slice 3: a refused draft gives up on its question and stops the run, and any other error
      still stops with no letter (tests); `isRequestRefusal` names only 400, 413 and 422 (tests);
      the words pass the plain-words and readability tests.
- [x] Slice 4: `boardGone` names 404, 410 and permanent refusals only (tests); a 404 board is
      quarantined on its second failure in a row, a first 404 and a 503 only back off, and the HN
      thread's 404 never counts (tests); a feed's 404 carries its status (test).

## Failure modes
An error the classifier doesn't know stays retryable, as today: being wrongly retried is safer
than wrongly giving up. A permanent refusal never stops the next pass: the inbox is read again on
its interval.

## Observability
The `google.read_pass` span keeps the error's class. The letter's reason code says it was refused.

## Out of scope
Changing which statuses Google's shared GET retries; other activities (later slices).
