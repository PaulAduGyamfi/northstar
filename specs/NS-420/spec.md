# NS-420: every stop has one button that moves it forward

Status: draft
Issue: #1003 (agent-filed, Parent: #794)
Requirements: APPLY-006, APPLY-009, RES-006, RES-007, UX-020
Rules that apply: ADR-0002, ADR-0003, ADR-0029, ADR-0039, ADR-0051; `.claude/rules/db.md`,
`gateways.md`, `web.md`, `tests.md`

## Why
Paul, 2026-12-10, in the polish before his local pilot: "Make 'Needs your hands' crystal clear:
Give every blocked submission or auth/verification step a plain-English reason and a direct
one-click recovery path."

NS-411 gave every stop card its kind. Many cards still end in "I submitted it" or "I gave up"
only. A page that changed, or a code step Paul has finished, has no way back to Northstar. On
Status, a stuck item offers Try again even where the fix is on another page.

## Audit (before this ticket)
| Stop | Card words | Button that moves it forward | Gap |
|---|---|---|---|
| `unmapped_required` | questions listed, link to Answers | none: answers don't re-prepare | needs "Prepare it again" |
| `mfa` at the form stage | "a code or link sent to your email" | none | needs "I've verified it, try again" |
| `mfa`, `login`, `account` at the account stage | account lead and password link | "My account is ready" | ok |
| `login`, `account` at the form stage | "a sign-in" | "Open the page", Pre-fill, "I submitted it" | ok (open, then I submitted it) |
| `captcha` | "a check that you're a person" | "Open the page", Pre-fill, "I submitted it" | ok |
| `form_changed`, `driver_error` (no press) | "the page changed…" | none back to Northstar | needs "Prepare it again" |
| `no_confirmation`, `outcome_unknown`, `driver_error` (press) | check-first line | "I submitted it" only | needs "It didn't go through, prepare it again" |
| a stuck item (each dead letter kind) | kind and reason in words | Try again / Stop trying / I'll do it myself | kinds whose fix is a page have no link to it |

## Behavior

### 1. "Prepare it again" on a form-stage stop (migration 0160)
- **The write path.** `retryHandoff` (`packages/db`, `handoff-retry-write.ts`) is the one new
  way back. It only acts on an open form-stage handoff of the candidate's own application while
  that application is `needs_human`. It closes the handoff and moves the application
  `needs_human` → `queued` by `user`, with reason code `handoff_retry` and key
  `application:<id>:handoff:<handoff id>:retry`. All of it runs under the application's row lock.
- **The two outcomes.**
  - `retry`: only when no press row exists for its submission, so the form can't have gone.
  - `retry_not_sent`: Paul's own "It didn't go through", allowed after a press. The card warns
    first that if it did go through, this applies twice.
- **The database enforces it too.**
  - A `BEFORE INSERT` trigger on `apply_handoff_done` refuses `retry` when a press row exists,
    and either retry outcome at the account stage.
  - `transitionApplication` refuses `needs_human` → `queued` except `account_ready` or
    `handoff_retry` by `user`, with a key naming this application's handoff closed that way.
  - `apply_submission_one_per_application` and `keyChain` release a submission whose form-stage
    handoff closed as `retry` or `retry_not_sent`, as they already do for `account_ready`.
- **Never under the old approval.** The decision stays spent:
  `apply_submission_decision_unique` replays the old claim, ended. The pipeline files a new round,
  a new package and a new request that waits for an approval.
- **No rule sends it after "It didn't go through".** The Gate holds a round of an application
  whose handoff closed as `retry` or `retry_not_sent` (`applicationSentBackByPaul`, outcome
  `sent_back_by_you`): Paul may have submitted on the site himself from the card. It waits for
  his own OK, as `offered_by_hand` does, and 0160's profile check holds the same at commit.
- **The API.** `POST /handoffs/retry` (session only, `{ handoffId, notSent }`) calls it. Each
  refusal is a fixed `409` code.

### 2. One button per card
`handoffCards` gives each card `actions`, in order. The first is the one main move:

| Kind and state | Actions |
|---|---|
| account stage | My account is ready, I gave up |
| answers, no press | Answer it (the application's answers page), Prepare it again, I submitted it, I gave up |
| code, no press | I've verified it, try again; Pre-fill; I submitted it; I gave up |
| sign-in or person check, no press | Open the site; Pre-fill; I submitted it; I gave up |
| page, no press | Prepare it again; What the browser saw; I submitted it; I gave up |
| any stop after a press | It went through; It didn't go through, prepare it again (with its warning); What the browser saw; I gave up |

A plain test fails when a handoff reason (`NEEDS_HUMAN_REASONS`, read from `packages/domain`, a superset of `HANDOFF_REASONS`) has no card
wording or no forward action, at either stage, pressed or not.

### 3. Needs your attention
Each dead-letter kind gets an optional `fix`: a link to the page that fixes it ("Reconnect Gmail
and Calendar", "Open Applications", "Open Status's background work"…), shown before Try again. A
test reads `DEAD_LETTER_KINDS` from `packages/db` and fails when a kind has no words or no way
forward: a fix link, or a Try again that starts work again.

## Acceptance criteria
- [ ] `retryHandoff` moves an unpressed form stop back to queued, once (a repeat replays).
- [ ] A retry with a press row and no "It didn't go through" is refused by the code and by the
      trigger (a direct insert).
- [ ] An account-stage handoff can't be retried.
- [ ] The next claim after a retry takes a fresh key, and the old decision's claim replays ended:
      a retried round can never claim under the old approval.
- [ ] A round after either retry is never rule-approved (`sent_back_by_you`), in code and at commit.
- [ ] The API refuses without a session and words each refusal by code.
- [ ] Every handoff reason has words and a forward action (web test).
- [ ] Every dead-letter kind has words and a way forward (web test).
- [ ] Plain words and readability hold for every new string.

## Failure modes
- **Paul says it didn't go through, and it did.** That is a second application. The card warns
  him to check the site or his email first, and no rule sends the round; it waits for him.
- **The application moved meanwhile.** The retry answers `not_needs_human` and nothing moves.
- **A double click.** The second is refused as already resolved, or replays the move by its key.

## Observability
- `handoff.resolved` carries the outcome `retry` or `retry_not_sent`; ids only.
- The move's event carries reason code `handoff_retry`.
- The Gate's hold is `sent_back_by_you`.

## Out of scope
- Changing what a run does after a retry (it is a fresh round, as after "My account is ready").
- Auto-retrying anything.

## Decisions made without Paul
- **Migration 0160** (the orchestrator gave the lane).
- **A retry needs a new approval.** The old decision is spent and never claims again.
- **"It didn't go through" holds every rule.** The next round waits for Paul himself.
