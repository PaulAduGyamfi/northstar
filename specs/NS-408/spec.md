# NS-408: approve fixed-text prep plans, follow-ups and recruiter replies by default

Status: draft
Issue: #981 (agent-filed). Parent: #794. Decision record: ADR-0053 (Proposed).
Requirements: APR-001, APR-003, RPL-002, RPL-004, REC-002, CAL-003
Rules that apply: ADR-0002, ADR-0017, ADR-0025, ADR-0031, ADR-0043, ADR-0050; `.claude/rules/db.md`

## Why
Paul, 2026-12-10: "When there's drafted answers, that's when it would need my approval, which
should just be one click. … Other than that, when it's using generic information that's already
been provided in my user profile or from my resume, it should just automatically apply without me
having to intervene."

NS-407 (#970) applies this to application packages. Three more Queue kinds carry only fixed text
and no drafted claim, yet still wait for a tap. Each was approvable by a rule since ADR-0043, but
only once Paul saved one:
- **Interview prep plans:** times on Northstar's own calendar; nobody is invited.
- **Follow-up nudges:** a fixed sentence, which only reaches Gmail drafts.
- **Replies to graded recruiter email:** a fixed sentence per grade, which only reaches Gmail
  drafts. No rule could approve these yet.

## Behavior
1. **Built-in rules.** Each of the three kinds has a built-in rule with no policy set, on by
   default. `BUILT_IN_KIND_RULES` in `packages/domain` gives each its name, daily limit and pause
   switch:

   | Kind | Rule | Daily limit | Switch |
   |---|---|---|---|
   | `prep_plan` | Prep plans by default | 5 | `agent:auto-prep-plan` |
   | `follow_up_nudge` | Follow-ups by default | 10 | `agent:auto-follow-up` |
   | `recruiter_reply` | Recruiter replies by default | 10 | `agent:auto-recruiter-reply` |

   A switch with no row is on, like ADR-0050's `agent:profile-send`.
2. **Paul's own rule wins.** A rule Paul saved for one of these kinds takes the request first, with
   his daily limit. The built-in rule steps in only when he saved none for that kind. Once his
   rule's limit is reached for the day, the built-in rule doesn't step in either.
3. **A paused switch turns the kind off,** his own rule included. Settings → "Send applications for
   me" shows each kind on or off from the switch. Off pauses the switch and drops his rule for that
   kind. On saves his limit as his rule (no limit, as before, when he picks none) and resumes the
   switch. Until he saves one, the page shows the built-in rule's limit and says Northstar starts
   out this way (`byDefault`). Status lists the three switches too.
4. **The new kind, `recruiter_reply`.** `fileReplyDraft` finds an `email_reply` eligible as a
   recruiter reply only from storage, in its own transaction. All of these must hold:
   - the body is exactly `Hi,` or `Hi <Name>,`, then "Thank you for reaching out.", then the
     `RECRUITER_REPLY_SENTENCES` sentence for the message's current letter;
   - the current letter is Paul's newest regrade, else the weighted grade, else the grade;
   - A and B take the interested sentence, C the "share more" one and D the polite no. An F gets
     no reply;
   - the reply cites nothing, asks nothing and has no Reply-To on another domain;
   - the message has a `recruiter_grade`.

   `RECRUITER_REPLY_SENTENCES`, `recruiterReplyKind` and the body builder move to `packages/domain`
   (`recruiter-reply.ts`). `packages/profile` re-exports them under the same names.
5. **The database matches the code** (migration 0158):
   - `approval_decision_policy_fields` allows a policy decision with no set under exactly these
     names and ADR-0050's.
   - A deferred `approval_policy_builtin_check` holds each built-in decision to its own request
     kind and to its switch not being paused.
   - `approval_policy_nudge_check` now accepts a policy-approved reply in either fixed shape: the
     nudge, unchanged, or the recruiter reply, with its sentence tied to the stored grade as in
     item 4.
   - A reply's shape must match its rule's kind. For a saved rule, the kind is read from the set's
     stored rules; for a built-in rule, from its name.
6. **Daily limits.** Each kind counts its own approvals. A nudge and a recruiter reply are both
   `email_reply` requests, so the count takes each rule's names (`policyApprovalsToday` with rule
   names).
7. **Unchanged:**
   - the undo window, `declined_before` and `verifyApproval`;
   - drafted answers and drafted replies, which still wait for Paul;
   - Gmail drafts written only by `funnel drafts`, so nothing is sent.

## Acceptance criteria
- [ ] With no saved rule and no paused switch, a stored prep plan, an eligible nudge and an eligible
      recruiter reply are each approved by policy under their built-in rule, with no set.
- [ ] A paused switch keeps its kind waiting, Paul's own rule included.
- [ ] Paul's saved kind rule approves under his name and limit; once his limit is reached, the
      request waits.
- [ ] A built-in rule's daily limit holds: the next one waits with `daily_limit`.
- [ ] A recruiter reply whose sentence doesn't match the stored letter, or cites something, or whose
      message was regraded to F, waits.
- [ ] The database refuses a forged built-in decision of the wrong kind, under a paused switch, or
      on a reply that isn't the right fixed shape for its rule's kind.
- [ ] The nudge and recruiter patterns in the migration equal the domain's builders (a test reads
      the migration).
- [ ] The Settings switch for each kind reads and writes the switch and rule as in item 3.

## Failure modes
A switch read that fails throws inside the filing transaction, so the request is never filed
half-decided and the producer's own retry rules apply. A database check refusal rolls the filing
back, and the producer records its usual letter.

## Observability
`approval.decided` keeps the rule's name in its payload. The feed line for a built-in rule says
"Approved automatically" and names the kind in fixed words. Kill switch flips are the existing
`kill_switch.*` events.

## Out of scope
- Application packages (NS-407).
- Drafted answers (ADR-0046).
- Sending anything: Gmail drafts stay `funnel drafts`' job.

## Open questions
- None. The daily limits are this ticket's choice; Paul can change each in Settings.
