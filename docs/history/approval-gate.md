# History: The Approval Gate

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- The Approval Gate (NS-119, ADR-0002, ADR-0017): the auto-approve rules and their evaluator in
  `packages/domain` (`approval.ts`; only application packages could be auto-approved until NS-352,
  ADR-0043, below), and
  the append-only `approval_*` tables with the Gate's one write path in `packages/db`
  (`approval-write.ts`: `requestApproval`, `setApprovalPolicies`, `listPendingApprovals`,
  `decideApprovals` for one or a batch, `undoDecision` inside the 2-minute undo window, and
  `verifyApproval`, which every gateway calls before it acts).
  Since NS-140 also `withdrawApproval`: Paul closes a pending or approved request, or a gateway
  closes an approval whose content changed (it passes the new hash, which must differ). A
  withdrawn request (`approval_withdrawal`, append-only) is neither pending nor approved:
  `verifyApproval` returns `Withdrawn`, the vault won't open under it, and its subject may be
  requested again (after Paul's withdrawal, always waiting for him). Since NS-239 the system may also withdraw an
  `application_package` request whose job's posting closed (`by: "system"`, `posting_closed`;
  code and the guard trigger refuse any other kind), which doesn't count as Paul's withdrawal. Since NS-211 the Apply
  Gateway is its gateway caller, through `requestOfDecision` (read-only: a decision id to its
  request, scoped by candidate).
  Since NS-139 the queue is in the app: the API's `GET /approvals`, `POST /approvals/decide`
  (one or up to 100 at once, reject with a reason) and `POST /approvals/undo` (since NS-325 also
  `POST /approvals/approve`, one application package), session only and
  the only callers of `decideApprovals`/`undoDecision` (`approvals.ts`, `approval-ports.ts`), and
  the web app's Queue (the **To approve** tab, `/approvals`) with an undo countdown to `effectiveAt`;
  since NS-296 (slice 2) one request at a time on a card, the rest as compact rows, and since slice 2b
  each named by its job's title and company (`readQueueNames`, `packages/db`, `queue-names-read.ts`,
  read-only: an application package or answer through its stored row, a reply through its message's
  link or Paul's link choice, a prep plan through its interview; `GET /approvals` gives `jobTitle`
  and `company` through `postingText`, null when unknown, never an id). Since slice 3 it has keys,
  each the same as a visible button (`queueKey` in `src/approvals.ts`: a approve, n not this one,
  u undo, j/k or the arrows between rows; nothing while typing, held, with a modifier, busy, in the
  reason form, inside "Decide several at once" or on a card Paul hasn't opened), and a
  notification's request waits behind "Show it" like any other. No inline edit or push approve yet.
  Since NS-353 (slice 1) routine requests are gathered into one card: `routineRequests`
  (`packages/db`, `routine-read.ts`, read-only, stored rows only) names the waiting answers with a
  stored draft, prep plans with a stored plan, and replies whose stored draft is exactly a nudge
  (`isNudgeBody`, no cites, follow-ups or Reply-To on another domain). `GET /approvals` gives each
  item `routine` (a failed read makes none routine), and the Queue's "Quick items" card
  (`app/approvals/digest-card.tsx`, `splitRoutine` and its words in `src/approvals.ts`) lists them
  with "Look at this one" and approves or turns down all of them through `POST /approvals/decide`,
  with the same undo; one Paul opened or a notification named goes on the one-by-one card. A
  drafted answer is banked and later counts as reuse, so "Approve" waits until Paul has shown every
  answer on the card (`digestActions`).
  Since NS-419 (#1002) each card says why it needs Paul: `GET /approvals` gives each item `needs`
  (reason codes, riskiest first, from `approvalNeeds`, `apps/api/src/approval-needs.ts`: the
  queue's own flags plus the request's stored facts through `readRequestFacts`, `packages/db`,
  read-only; a failed facts read only leaves them coarser) and `newAnswers`. To approve words them
  (`needLine`, `apps/web/src/approval-needs.ts`), shows a risk badge in words (`riskOf`, a fixed
  table), groups the rows by main reason (`groupRows`) and offers "Approve all in this group" for
  only what a batch may take (`groupBatch`: `batchItems`, never a career site's application); the
  rest read "Approve on its own card". The group button and "Decide several at once" send
  `batch: true` to `POST /approvals/decide`, so every approve-alone check runs even for one card
  (before, a single id skipped them); group approve takes low-risk cards only, and a package whose
  facts couldn't be read reads `facts_unknown` (medium). No Gate rule changed.
  Since NS-421 (#1006, Paul's "Sure") each group puts the most urgent cards first, from stored
  times only (`readRequestUrgency`, `packages/db`, read-only): a prep plan for an interview in the
  next 48 hours, then a reply to an email the company sent in the last 24 hours, then an
  application for a posting under a day old (freshest, then best fit), then the rest, newest
  first. `GET /approvals` gives each item `urgency` (`urgencyOf`, `apps/api/src/approval-urgency.ts`,
  by the server's clock; a failed read leaves none urgent), and To approve orders by it
  (`urgencyOrder`) and shows a chip in words (`urgencyChip`, `apps/web/src/approval-needs.ts`).
  The one-by-one card starts with the most urgent (`urgentFirst`). Ordering never changes what may
  be approved.
  Since slice 2 routine requests are never pushed one by one: the worker's approval step
  (`pushApprovals`, `notify-approvals.ts`) asks `routineRequests` which waiting requests are
  routine (a failed read pushes them one by one, as before) and pushes them together once a UTC day
  as a strict `{ v, kind: "quick_items", count }` push ("N quick items are waiting. Open To approve
  to look at them.", opening `/approvals`, one replacing tag; mirrored in `sw.js`), each claimed
  under its own key, all or nothing, like the overflow push. `quickItemsPushedToday`
  (`packages/db`, read-only) says whether a routine request was claimed today; routine requests
  filed after it wait unclaimed for the next day's push (only while still within the 24-hour push window: one filed just after a day's push may get none, and still waits in To approve).
  No migration.
  Since NS-326 (#572, APPLY-004) Paul sets his auto-approve rule in the app: a rule may carry
  `maxPerDay` (1–25, optional; `PolicyRule`, no migration), and `requestApprovalWithFacts` counts
  today's live policy approvals (not undone, by the Gate's clock, under the candidate's row lock)
  and passes the count to `evaluatePolicies`, which fails the rule with `daily_limit` once it is
  reached. `previewPolicy` (`packages/db`, `policy-preview-read.ts`, read-only) replays a rule
  over the last 30 days' stored package facts (at most 1,000) and counts what it would have sent.
  The API's `GET`/`POST /settings/send-for-me` and `POST /settings/send-for-me/preview` (session
  only, `apps/api/src/send-for-me.ts`) store one rule named `Strong matches` as a whole set
  through `setApprovalPolicies` (off is an empty set; a refusal names fields only), and the web
  app's "Send applications for me" (`/settings/send-for-me`, `src/send-for-me.ts`) words it. The
  APPLY-003 floor (a known job site, a form sent before), `declined_before` and the undo window are
  unchanged; factual answers still count as new (gaps 2 and 3 of `specs/NS-316/auto-policy.md`).
  Since NS-352 (ADR-0043, Paul on 2026-12-09) a rule may also be of kind `prep_plan` or
  `follow_up_nudge` (`KindRule`: a name and an optional `maxPerDay`, no conditions; off until Paul
  saves one). Which requests qualify is the Gate's call from storage, inside the filing transaction,
  through `requestApprovalIfEligible` (`approval-write.ts`, exported from that file only):
  - a prep plan filed by `requestPrepPlanApproval`;
  - a reply whose body is exactly a nudge (`isNudgeBody`, `NUDGE_SENTENCES` moved to
    `packages/domain`), citing and asking nothing, no Reply-To on another domain, to an address on
    one of the company's own domains Paul entered, answering an email that domain vouched for on an
    application in a nudge stage (`isEligibleNudge`).

  Since NS-365 (ADR-0046, amending ADR-0043 items 4 and 7; migrations 0137–0138) a rule may also
  bank a drafted answer ("Grounded answers", off until Paul saves it). `fileAnswerDraft` stores the
  draft's `grounding` (its sentences, each citing story or atom ids with verbatim quotes;
  `answer_draft.grounding`), and inside the filing transaction the Gate re-reads the cited approved
  stories (their four parts, never the title) and current resume lines and runs
  `validateAnswerDraft` (`packages/domain`, `answer-grounding.ts`: every sentence cites, quotes of
  2+ words, names and numbers from what it cites), then the database's own rule
  `answer_grounding_ok`; only then is it eligible. The deferred `approval_policy_answer_check`
  refuses at commit a policy approval of an answer that isn't a Gate-filed draft (`actor =
  'system'`) passing that same function, so the code and the database never disagree. A typed or
  edited answer is never rule-approved. A rule-banked answer counts as `new` for any package rule,
  and the check proves names and numbers, not claims, so a package that sends one
  (`ruleBankedAnswerPackages`, `packages/db`: any text in it equal to a rule-banked answer, company
  filled) normally needs its own Review card after the API served its answers
  (`read_answers_first`, remembered 30 minutes in memory). ADR-0067 permits manual batch approval
  only when explicit locks cover every exact supported question and answer. Recheck revisions
  under the candidate lock before deciding. Keep automatic approval and notification restrictions
  (`approve_in_queue`) unchanged. The
  quote, name and number rules live once in `packages/domain` (`answer-quote.ts`,
  `answer-names.ts`); `packages/profile` re-exports them. `maxPerDay` counts that kind's approvals only
  (`policyApprovalsToday`'s `kind`). Migration 0132 lets the decision trigger accept those kinds,
  and a deferred constraint trigger (`approval_policy_nudge_check`) rolls back a policy approval of
  a reply that isn't such a nudge at commit, with the same pattern `isNudgeBody` accepts (a test
  holds them equal). Saving "Send applications for me" keeps the other kinds' rules. Since slice 2 that page
  has a switch per kind ("Interview prep time", "Follow-up emails", each with a daily limit): the
  API's `GET`/`POST /settings/send-for-me/kinds` (session only, `apps/api/src/send-for-me.ts`)
  replace only that kind's rule (`KIND_RULE_NAMES`; off drops it), check the whole set with
  `parsePolicySet` and keep every other rule; the web app's `KindSwitch`
  (`app/settings/send-for-me/kind-switch.tsx`, words in `src/send-for-me.ts`) says what each does
  and that a follow-up only reaches Gmail drafts.
  Since NS-407 (ADR-0050, Proposed; Paul, 2026-12-10: "when it's using generic information that's
  already been provided in my user profile or from my resume, it should just automatically apply")
  a built-in rule, "Your profile only" (`PROFILE_RULE_NAME`, `evaluateProfileRule`,
  `packages/domain`), approves a package by itself when none of Paul's own rules did and the Gate
  derived `profileOnly` from storage. That means a job in the queue band, no account or Oracle part,
  no drafted or rule-banked words, no value that needed his tick, and his own cover letter only.
  For a general filler package (`fromPaulsDetails`, `generic-package-approval.ts`), every first-page
  value must be one the Gate's own reading of its label gives:
  - a contact box by `contactFieldOf`;
  - a setting by `answerFactual` and NS-277's `knownWording`, all moved to `packages/domain`;
  - a banked answer by `labelReuse`.

  For a Greenhouse package, every field must be one of these: a verified claim of an answer Paul
  banked himself, his own answer for this application, or (NS-416) the value the Gate itself reads
  from his settings for the stored label. That reading is `answerFactual` with `knownWording`, never
  a disguised label, and exactly the choice assembly gives. It drops the APPLY-003 floor and "factual
  settings count as new" for this rule only. It is on unless Paul pauses `agent:profile-send`
  (Status offers it from the start; since NS-416 so does "Send applications for me",
  `ProfileSwitch`, which flips the same switch).
  - The decision names no policy set (`approval_decision_policy_fields` allows that for this rule
    name only).
  - The deferred `approval_policy_profile_check` (migration 0155) re-checks the stored facts and
    the switch at commit.
  - The trigger also refuses an application once offered the by-hand exit.
  - `declined_before`, `offered_by_hand`, `reworded_resume`, the undo window and the daily limit
    (25) still hold. So does a daily limit on Paul's own rule: once his rule reaches it, the
    built-in rule sends nothing more that day.
  - `submitGeneric` refuses a policy decision, except one under this rule with no account step
    or Oracle part (`VerifiedApproval.ruleName`). A saved rule can't take this rule's name
    (`parsePolicySet`). Since NS-423 such a submission is recorded as sent by a rule
    (`submittedVia: "auto"`), as the deterministic path's is, and the general filler's Gate
    derives the package inside its filing transaction, as `requestPackageApproval` does.
  - Its feed line is "Approved automatically: every answer came from your profile".
  - Since NS-416 Activity's "Going out by themselves" (`app/auto-approved.tsx`) lists what any rule
    approved still inside its undo window: `readUndoableAutoApprovals` (`packages/db`,
    `auto-approved-read.ts`, read-only), served by the API's `GET /approvals/auto-approved` (session
    only; the job's names through `postingText`, `byProfileRule` instead of a rule's name).
    Undo is the Queue's own `POST /approvals/undo`.
  - An Oracle package still waits. To approve's tick list has "Add them and approve"
    (`TICK_AND_APPROVE_BUTTON`): one press ticks the values and then approves the edited request as
    Paul, through the Queue's own decide.
  Since NS-408 (ADR-0053, Proposed; the same words of Paul's) prep plans, follow-up nudges and a
  new kind, `recruiter_reply`, are approved by default too: each fixed-text kind has a built-in
  rule with no policy set (`BUILT_IN_KIND_RULES`, `evaluateBuiltInKind`, `packages/domain`):
  "Prep plans by default" (5 a day), "Follow-ups by default" (10) and "Recruiter replies by
  default" (10).
  - Paul's own rule of the kind is tried first, with his limit; once his limit is reached, the
    built-in rule sends nothing more that day.
  - Each kind pauses with its own switch (`agent:auto-prep-plan`, `agent:auto-follow-up`,
    `agent:auto-recruiter-reply`; no row is on), which also stops his own rule (`kind_paused`).
    Status offers the three from the start.
  - `fileReplyDraft` finds a reply eligible as `recruiter_reply` only from storage: the message's
    stored grade, Paul's newest regrade first, else the weighted grade, else the grade, A to D; the
    body exactly that letter's fixed reply (`isRecruiterReplyBody`; `RECRUITER_REPLY_SENTENCES` and
    `recruiterReplyKind` moved to `packages/domain`, re-exported by `packages/profile`); no cites,
    follow-ups or Reply-To on another domain. Approving one only lets `funnel drafts` put it in
    Gmail drafts; nothing is sent. `readApprovedReplies` leaves out one a recruiter rule approved
    once Paul's regrade no longer fits its sentence (an F gets none), by the same SQL rule, and
    the regrade itself withdraws such a reply for him (`withdrawUnfitReplies`,
    `recruiter-regrade-write.ts`), so the feed says so. Each built-in rule's approval has its own
    feed line ("Approved automatically: …", `BUILT_IN_FEED`).
  - A nudge and a recruiter reply count their daily limits apart (`policyApprovalsToday`'s rule
    names).
  - Migration 0158 lets the decision CHECK take those names with no set. Its deferred
    `approval_policy_builtin_check` holds a fixed-text kind's policy decision to its request kind
    and its unpaused switch, and `approval_policy_nudge_check` now takes a policy-approved reply
    only in its rule's kind's fixed shape: a saved rule's kind from the stored set, a built-in
    rule's from its name (`approval_policy_rule_kind`).
  - Account → "Sending without asking" shows each of the three on from its switch (`byDefault`
    while Paul saved no rule of his own). Off pauses the switch and drops his rule; on saves his
    limit as his rule and resumes the switch. "Replies to recruiters" is a new switch there.
