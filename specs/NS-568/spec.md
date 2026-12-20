# NS-568: SRC-014 full time-to-apply chain and approval-delay view

Status: approved by Paul (2026-12-20)
Requirements: SRC-014, SRC-012 (freshness first), DSH-002, DX-003 (no rate from a handful)
Rules that apply: ADR-0012 (append-only; nothing new stored here), ADR-0050 (the "Your profile
only" rule), `.claude/rules/db.md`, `.claude/rules/tests.md`, AGENTS.md "Nothing personal in
events, spans, logs".

## Why
Speed matters only until the shortlist fills, and no ATS scores early applicants. Today the
metrics page shows time to apply as three coarse buckets (`timeToApplyBucket`). Nothing measures
where the time actually goes, least of all the wait for Paul's approval tap between a ready
package and the send. SRC-014 asks for the whole chain, with the human approval delay shown on its
own, "so the user can see when *they* are the bottleneck".

## Behavior
- Every application has a time-to-apply chain, derived on read from what is already stored. No new
  column, table or migration.
  - `posted_at`: the job's `posted_at`, or null when it is unknown.
  - `detected_at`: the job's `first_seen_at`.
  - `package_ready_at`: the application's `package_ready` move. With an approval, it is the newest
    one at or before that approval, so a round prepared again is measured from its own ready time.
    Without one, it is the newest, the round that waits now.
  - `approved_at`: the `decided_at` of the first approval of one of the application's package
    requests that was not undone. Either table counts, and so do Paul's decisions and a rule's.
    `decided_at` is the tap, not the end of the undo window, which isn't Paul's delay. The chain
    also records who approved: `paul` or `rule`.
  - `submitted_at`: the first `submitted` move.
- Stage deltas, each null unless both ends are known:
  - detect = posted → detected;
  - prepare = detected → package ready;
  - approval = package ready → approved (the human approval delay);
  - send = approved → submitted;
  - total = posted → submitted.

  A negative delta is skipped and counted, never shown (two clocks: a board's posting date and
  ours).
- `timeToApplySummary` gives the median and 90th percentile in hours for each stage, over
  applications created in the last 30 days. Below `MIN_SAMPLE` a stage shows its count only
  (DX-003). The approval delay is its own block, split by who approved, Paul or a rule, so his own
  wait isn't diluted by instant rule approvals. The block also counts how many packages are ready
  and still waiting for him: an application whose newest package has no live decision and no
  withdrawal (the Queue's pending rule), so a rejected round isn't waiting and a new round after an
  earlier approval is.
- `GET /pipeline/time-to-apply` (session only) returns that summary.
- The metrics page gets a "Time to apply" section with two parts: the approval delay first, under
  its own heading, then the other stages. Its read is separate, so a failure leaves the rest of the
  page alone.

## Acceptance criteria
- [x] Domain: a synthetic application with all five times gives the exact deltas. The approval
      delay comes back separately, with its approver. A missing end gives null, and a negative
      delta is skipped and counted.
- [x] Domain: a re-prepared round measures the approval from its own `package_ready`.
- [x] Domain: below `MIN_SAMPLE` a stage gives no median, and at `MIN_SAMPLE` it gives the
      nearest-rank p50 and p90.
- [x] DB: `readTimeToApplyRows` (`time-to-apply-read.ts`) reads the chain inputs for the candidate's own applications only.
      An undone approval doesn't count, a generic package's approval does, and the reader returns
      only times, codes and the approver.
- [x] API: the endpoint needs a session, and a failed read is a 503 `unavailable`, never zeros.
- [x] Web: the section renders the approval-delay block separately, and "too few yet" below the
      minimum.
- [x] `/verify` is green in domain, db, api and web.

## Failure modes
- The database read fails: the endpoint returns 503, and the section says these times can't be
  read right now. The rest of the page is unaffected.
- A job has no `posted_at`: detect and total are null for that job. It is never guessed from
  `first_seen_at`, which would make every undated job look instant.
- Times out of order: the delta is skipped and counted under "left out".

## Observability
- The read's span `db.pipeline.time_to_apply` carries one attribute, the row count.
- The endpoint's span carries only the error's class on a failure.
- No events: this is a read.

## Out of scope
- Showing the chain on one application's page (SRC-014's "shown on the application"): this is a
  follow-up.
- Any change to sending or approval: ADR-0078 is untouched, no freeze is lifted, there's no LLM.
- Storing the chain. If it is ever stored, that needs a new decision.

## Open questions
- The window is applications created in the last 30 days, the same as the latency section's
  window. Should it follow a different anchor?
