# NS-427: fewer pushes, and a confirmation email clears a handoff

Status: draft
Requirements: APPLY-006, INB-004, INB-011, CAL-003, APR-003, RES-006
Rules that apply: ADR-0002, ADR-0007, ADR-0032, ADR-0016; `.claude/rules/db.md`,
`.claude/rules/worker.md`, `.claude/rules/web.md`, `.claude/rules/tests.md`
Parent: #794 (Paul's audit of 2026-12-10, hands-off slice), issue #1013

## Why

Paul's audit found that the hands-off flow still interrupts him. Pushes run to 50+ a day. An
application the job site really took can sit in "Finish it yourself" even after the company's
own confirmation email arrives. Prep planning stays off unless he sets a flag he doesn't know
about. And Northstar keeps drafting cover letters without ever offering to use his own.

## Slices

One PR per slice, in this order.

1. **A confirmation email clears the handoff** (item 2, P1). Includes a migration.
2. **Push digest** (item 1, P1).
3. **Prep planning on, and the cover letter offer** (items 3 and 4, P2).

## Behavior

### Slice 1: a confirmation email clears a handoff where the form may have gone out

**When the email clears the handoff.** The inbox run's status step (`runStatusMoves`) already
moves an application by itself on a confirmation email that matchMail linked from the company's
own domain. Today it does nothing when the application waits at `needs_human`. After this slice
it clears the handoff when every one of these holds:

- the email's kind is `confirmation`, and the rules sorted it (never the model's reading of an
  untrusted body);
- matchMail linked it by the application's own tag or a thread already linked to it (never by
  sender alone, which can't tell two jobs at one company apart), and the company's own domain
  vouched for its sender (`verifiedBy: "company"`);
- the application is at `needs_human`;
- the application's newest submission ended `needs_human` with a reason where the form may have
  gone out (`MAY_HAVE_GONE_REASONS`: `no_confirmation`, `driver_error`, `outcome_unknown`);
- that submission has a press row (`apply_submission_press`);
- its handoff is at the `form` stage and still open;
- the email was received after that submission's press (not after the handoff opened: the
  confirmation often lands while the run still waits for the page, and the stale sweep opens an
  `outcome_unknown` handoff 15 minutes or more after the claim).

All of these are checked again in the write's own transaction, under the handoff's and the
application's row locks.

**The write.** `clearHandoffByMail` (`packages/db`) does three steps:

1. It closes the handoff once with a new outcome, `mail_confirmed` (the migration widens the
   CHECK). The `handoff.resolved` event is by `system`.
2. It moves the application `needs_human` → `submitted` by `system`. The reason code is
   `mail_confirmed_handoff`. `submittedVia` is the stopped submission's own decision (`auto` for
   a rule, else `approved`), as the stale sweep's finishing does. The key is
   `mail:<gmail id>:status_submitted`.
3. It moves the application `submitted` → `confirmed` by `system` with reason code
   `mail_verified`, under the email's own move key (`mail:<gmail id>:status`).

**Why each step is safe.**

- Each step replays by its key.
- A crash between steps is finished by the next run: the email's move key isn't stored yet, so
  it is read again, and the close replays.
- `transitionApplication` refuses any `needs_human` → `submitted` move by `system` without that
  reason code and a key naming a handoff closed as `mail_confirmed`. So no other caller can mark
  a stopped application sent.

**What doesn't qualify.** Any other email about a `needs_human` application does nothing, as
today:

- one the model sorted, or one whose sender only the job site vouched for;
- one about a handoff where the form can't have gone out, that wasn't pressed, or was already
  closed.

The reader offers a `needs_human` email only while such a stop is open on the newest submission
and was pressed before the email came, so an email that can clear nothing is never read again
(NS-321's rule).

Paul's card keeps "I submitted it".

**What Paul sees.** The card leaves "Finish it yourself". The feed says the application was sent
and confirmed by the company's email. The existing confirmed push fires once, as for any
`mail_verified` move.

### Slice 2: push digest

- **Waiting applications go out as an hourly digest.** At most one push an hour for application
  packages. When one waiting application is new since the last digest, it is pushed alone with
  "Approve", as today. When two or more are new, one digest push says "N applications are
  waiting" and opens To approve. Each request is still claimed once (all or nothing for a
  digest), so nothing is pushed twice. Other request kinds keep today's rules (routine ones
  already share the daily quick-items push).
- **"Application sent" and "Application confirmed" fold into one evening summary.** One push a
  day, at the first pass after 19:00 in Paul's alert time zone. If he has no zone, 19:00 UTC. It
  says "Today: N sent, M confirmed" and opens Activity. Each event is claimed once, all or
  nothing. An unchecked "may confirm" proposal still counts in the attention push, never twice.
- **Target:** about 5–8 pushes a day.

### Slice 3: prep planning on, and the cover letter offer

- **Prep planning.** `WORKER_PREP_PLAN` defaults on whenever `PREP_TIME_ZONE` or
  `ALERT_TIME_ZONE` is set. `off` keeps it off, and with no zone it stays off and is named in the
  start log, as now.
- **Cover letter offer.** Once Northstar has drafted cover letters for two applications and Paul
  has no letter of his own, Activity shows "Add your own cover letter" once. It links to Settings
  → "Your cover letter" and has a "Not now" button. "Not now" stores one event by `user`, and the
  card never shows again. Adding a letter also ends it.

## Acceptance criteria

Slice 1:

- [ ] A rules-sorted confirmation from the company's own domain, linked by the application's tag
  or thread, clears a pressed handoff where the form may have gone out. The handoff closes as `mail_confirmed`, and the application
  goes `needs_human` → `submitted` → `confirmed`.
- [ ] A model-sorted email, an ATS-vouched email, an unpressed handoff, another reason, an
  `account` stage, an already-closed handoff, a sender-only link, or an email received before the press each do
  nothing.
- [ ] Running the step twice moves the application once and writes one close.
- [ ] A run that stopped after the close, or after the first move, is finished by the next run.
- [ ] `transitionApplication` refuses `needs_human` → `submitted` by `system` without the reason
  code and a matching closed handoff.

Slices 2 and 3: tests named in their PRs.

## Failure modes

- **The database fails mid-way.** The step stops (`stoppedBy`). Keys make the next run finish
  the job, and the handoff stays on screen until then.
- **The application moved meanwhile** (Paul pressed "I submitted it", or withdrew it). The close
  or the move is refused and counted under `refused`. Nothing is half-written that the screen
  can't show.
- **A push service is down.** Same as today: `push.notify` letters, never a second push.

## Observability

- New outcome `mail_confirmed` on `handoff.resolved`.
- Status moves carry reason codes `mail_confirmed_handoff` and `mail_verified`.
- The `mail.status_moves` span gains `cleared` (a count).
- Digest and summary pushes record `push.sent` / `push.not_delivered` as today, with counts only.

## Out of scope

- Clearing a handoff for any other reason.
- A proposal for Paul from a weaker email (his card already has "I submitted it").
- Changing what the Gate approves.

## Open questions

- The evening hour (19:00) is a choice made without Paul. It is recorded in the PR.

## Follow-up for existing and new receipts (INB-004, INB-011, APPLY-006)

Revisit still-open form handoffs independently of the normal mail window. Authenticated
shared job-site mail needs the application's own tag, an independent deterministic receipt
check against the employer and any stated role, and delivery after the latest press.
The same evidence can settle a post-submit CAPTCHA or MFA stop. Never act on a model label
alone. Cache only the link id, verdict and check time. Respect the mail status switch,
retry transient read failures and commit both moves together with the handoff closure.
Ordinary proposals, account setup, manual resolutions and pre-submit stops stay unchanged.

## Issue #1013 follow-up

Schedule one application approval notification per hour. Keep Approve for a single item. Group submitted applications and checked receipts at the first pass from 19:00 in ALERT_TIME_ZONE or UTC. Include unchecked receipts in attention. Offer a letter in Activity after two distinct drafts and remember dismissal.

### Plan and verification

Worker scheduling uses the existing push ledger and candidate locks. Direct, unscheduled callers retain immediate mode. No schema change. The cross-package diff includes the browser service worker and both sides of the Activity offer.

Synthetic scheduled and immediate deliveries, claim windows, service worker parity, cover letter eligibility, session isolation and type checks. Receipt handoffs were addressed in #1027 and #1146. The prep default remains pending approval to change the existing default-off assertion.

## Last slice: prep planning on by default (item 3, P2; claimed 2026-12-19 by ns-427-prep)

Paul cleared `needs:paul` on 2026-12-19, approving the change to the default-off assertion.

**Behavior.** In `apps/worker/src/config.ts`, `prep()`:
- `WORKER_PREP_PLAN` unset: **on** when `PREP_TIME_ZONE` or `ALERT_TIME_ZONE` is set, else off.
- Unset with no zone: off, with no start-log warning, because Paul never asked for prep.
- `WORKER_PREP_PLAN=off` keeps it off whatever zone is set.
- `WORKER_PREP_PLAN=on` is unchanged. With no zone it plans nothing and names `PREP_TIME_ZONE`.
- A bad value still stops the worker at start.
- On by default with a bad zone or setting: it plans nothing and names that setting, as with `on`.

Plans are still only proposed and filed with the Gate. Nothing reads or writes a calendar, and
writing approved plans stays with `funnel prep` and the write grant.

**Tests (`apps/worker/src/config.test.ts`).**
- One changed assertion, old → new: "is off by default, whatever the prep settings say" (`PREP_TIME_ZONE` set → `{config: null, problem: null}`) becomes "is on by default when Paul named a zone" (`PREP_TIME_ZONE` set → the 09:00–17:00 config in that zone).
- New tests:
  - `ALERT_TIME_ZONE` alone turns it on.
  - No zone keeps it off with no problem.
  - `off` with a zone keeps it off.

**Docs.**
- `.env.example`: the prep comment and `WORKER_PREP_PLAN`.
- `docs/runbooks/beta.md` step 6.
- `.claude/rules/worker.md`: replace "Never default it on."
- `docs/history/worker.md`.
- The `loop-pass.ts` and `worker-loops.ts` comments, if they say "off unless".

**Acceptance.**
- **Status copy (`apps/web/src/loops.ts`, from review).** The prep loop's "Off" line now names
  the missing time zone or `WORKER_PREP_PLAN=off`, not a switch to turn on. Its exact-string test
  in `loops.test.ts` follows: old "Off. It stays off until you turn it on, as …" → new "Off. It
  starts once your time zone is set, unless WORKER_PREP_PLAN is off, as …".
- **Also tested:** a bad zone, when prep is on by default, is named and nothing is planned.
- **Known effect.** Prep plans are approved by default (ADR-0053, "Interview prep time"), so with
  the Drafts and prep time grant allowed, an alert zone alone now leads to prep blocks on
  Northstar's own calendar. Paul can stop this with `WORKER_PREP_PLAN=off`, by turning off
  Interview prep time, or by pausing the write grant.

- [x] Each default case above holds, and each is tested.
- [x] Worker and web lint, typecheck and tests pass.
