# NS-326: Send applications for me: auto-approve rules in Settings

Status: in progress
Requirements: APPLY-003, APPLY-004, APR-001, APR-004
Rules that apply: ADR-0002 (Approval Gate), ADR-0016 (autonomous lane), ADR-0017 (approval
records, policy sets, undo window), `.claude/rules/db.md`, `.claude/rules/web.md`

Issue: #572 (agent-filed, `Parent: #493`). Gap 1 of `specs/NS-316/auto-policy.md`.

## Why
Paul chose "send strong matches automatically" (2026-12-02). The Gate already evaluates stored
auto-approve rules (`evaluatePolicies`), but nothing lets Paul set them: `setApprovalPolicies` has
no caller, so every package waits. He needs to set and see the rule in the app, in plain words,
and see what it would have done before he turns it on.

## Behavior
- **The rule.** `PolicyRule` gains an optional `maxPerDay` (1–25): at most that many policy
  approvals a UTC day by the Gate's clock. `evaluatePolicies` takes the count of today's live
  policy approvals (default 0) and fails a rule at its limit with the new condition
  `daily_limit`. A rule without `maxPerDay` behaves exactly as before, and older stored sets still
  parse.
- **The Gate.** When the set in force has a rule with `maxPerDay`, `requestApprovalWithFacts`
  locks the candidate's row and counts today's live policy approvals (decided by `policy`, not
  undone, `decided_at` on today's UTC date by `northstar_gate_now()`), so two filings at once can't
  both pass the limit. Everything else the Gate does is unchanged: the APPLY-003 floor (a known
  site and a form seen before), `declined_before`, the 2-minute undo window.
- **What it would have done.** `previewPolicy` (`packages/db`, read-only) replays one rule over the
  `application_package` requests filed in the last 30 days by the Gate's clock, oldest first, using
  their stored facts and the same evaluator, counting each UTC day's approvals for the limit. It
  answers how many it looked at and how many the rule would have sent. Counts only.
- **The API.** Session only, Paul's: `GET /settings/send-for-me` (whether it is on, the rule's
  values, and how many other stored rules there are), `POST /settings/send-for-me` (on with the
  rule, or off), stored through `setApprovalPolicies` as a whole set: one rule named
  `Strong matches`, or an empty set for off. `POST /settings/send-for-me/preview` answers the
  counts for a rule before it is saved. A refused rule is `400 invalid:<fields>`, never a value.
- **The page.** Settings → "Send applications for me" (`/settings/send-for-me`, listed under "How
  Northstar works"): on or off; "Only jobs that match at least N"; "Only answers you already
  approved" (exact, or also close matches); "Longest written answer: N words"; "At most N a day".
  It says in plain words what is always required (a job site Northstar knows, a form it has seen
  before) and that each one still waits two minutes so Paul can stop it. "Check what it would have
  sent" shows the preview's counts. Plain words, held by the web app's word tests.

## Acceptance criteria
- [ ] `evaluatePolicies` fails a rule at its daily limit (`daily_limit`) and passes it under; a
      rule with no limit is unchanged; an older stored set without `maxPerDay` still parses.
- [ ] The Gate approves by policy until the day's limit and then makes the next package wait;
      a policy approval Paul undid doesn't count; yesterday's don't count.
- [ ] `previewPolicy` counts the last 30 days' packages the rule would have sent, applying the
      daily limit per day, and ignores other kinds and older requests.
- [ ] The API refuses without a session, stores a valid rule as one set and "off" as an empty
      set (an `approval.policies_set` event by `user`), and refuses a bad rule naming fields only.
- [ ] The page shows the rule in plain words, saves it, and shows the preview; the word tests pass.
- [ ] Checks pass in every package touched.

## Failure modes
A set that no longer parses counts as no rules (unchanged). A failed read on the page says it
can't check, with Try again ("Nothing is lost."). The preview failing never stops saving.

## Observability
`approval.policies_set` (existing: the rule count and version, by `user`). A policy decision names
its set and rule (existing). The daily limit's miss shows in the outcome as `daily_limit`.

## Out of scope
Gaps 2 and 3 of the report ("form seen before" almost never true; factual answers count as new):
both loosen a floor Paul set and need an ADR. The page says so plainly. No migration.

## Open questions
None.
