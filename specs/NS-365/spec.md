# NS-365: Bank grounded answer drafts under an optional rule

Status: implemented
Requirements: ANS-004, ANS-005, ANS-006, APR-001
Rules that apply: ADR-0002, ADR-0004, ADR-0017, ADR-0043 item 7, `.claude/rules/db.md`, `.claude/rules/web.md`

## Why

Paul allowed a saved rule to bank drafted answers. Today every draft waits for his manual approval. The Gate must verify its evidence from stored stories and resume lines before a rule can approve it.

## Behavior

An answer rule is off by default. When enabled, only a newly filed model draft whose text is grounded in stored, approved evidence can be auto-approved. A typed or edited answer still waits for Paul. Banking never submits an application. A rule-banked answer counts as new when an application package is reviewed, so it cannot by itself cause automatic sending.

## Acceptance criteria

- [x] The filing transaction rechecks every cited quote against current approved stories and resume lines; missing, stale or unsupported claims stay manual.
- [x] The Gate derives eligibility from stored evidence, not a producer-supplied flag.
- [x] The answer policy is off by default and configurable in Send applications for me without dropping other rules.
- [x] The decision trigger accepts only eligible policy-approved answers and the bank records their policy origin.
- [x] Rule-banked answers never earn exact-reuse credit toward package approval.
- [x] Focused tests cover eligibility, denial, daily caps, manual edits and repeat filing; web, domain and database checks pass.

## Failure modes

A failed evidence read or validation leaves the answer waiting for manual approval. A failed database check rolls back both the decision and draft; it cannot leave an approved answer without evidence. The existing Queue and status messages show when a read fails.

## Observability

The existing approval and answer-bank events record the actor and rule ID without answer text. No answer or cited quote enters logs or spans.

## Out of scope

Changing the application-package auto-send rule, widening email approval, adding a model call, or changing the two-minute undo window.

## Open questions

None requiring Paul before implementation. ADR-0043 already chooses `new` for rule-banked reuse.

## Follow-up — Explicit answer verification for manual batches (APR-002, ANS-003)

A person who has inspected an exact reusable question and answer in Review can verify it for
future batch decisions. Read the latest version and user locks when listing and deciding.
Revoking the lock in Review or Settings takes effect on the next decision, including from an
already-open queue. No lock grants an approval, authorizes a notification action or changes
the bank origin. See ADR-0067 for the scope and tests in the package, API and Review suites.
