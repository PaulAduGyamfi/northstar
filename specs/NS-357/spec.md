# NS-357: Permanent errors stop retrying and become visible

Status: in progress (slices 1–2 merged in #754 and #759; slice 3)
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

**Later slices:** the board poll.

## Acceptance criteria
- [x] A Google refusal is marked, a fault isn't (tests).
- [x] `permanentReason` names the two kinds and nothing else (tests).
- [x] The activity throws a non-retryable `PermanentFailure` for a Google refusal and still a
      retryable one otherwise, a Claude refusal included (tests).
- [ ] The workflow records `<what>_refused`: its pieces are unit-tested (`isPermanentFailure`, the
      key, the activity's letter), and the bundle builds, but no test runs the workflow itself.
      That needs Temporal's test server (`temporal.test.ts`, CI only); a later slice adds it.
- [x] The words exist and pass the plain-words and readability tests.
- [x] AGENTS.md and the worker rule describe it.
- [x] Slice 2: each refusal carries its code, and only `not_found` and `private_address` aren't
      permanent (tests).
- [x] Slice 2: the form read takes a permanent refusal as unreadable with a breaker success, and
      still retries a `not_found` one against the breaker (tests).
- [x] Slice 3: a refused draft gives up on its question and stops the run, and any other error
      still stops with no letter (tests); `isRequestRefusal` names only 400, 413 and 422 (tests);
      the words pass the plain-words and readability tests.

## Failure modes
An error the classifier doesn't know stays retryable, as today: being wrongly retried is safer
than wrongly giving up. A permanent refusal never stops the next pass: the inbox is read again on
its interval.

## Observability
The `google.read_pass` span keeps the error's class. The letter's reason code says it was refused.

## Out of scope
Changing which statuses Google's shared GET retries; other activities (later slices).
