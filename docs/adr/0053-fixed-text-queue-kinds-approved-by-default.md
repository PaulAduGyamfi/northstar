# ADR-0053 — Fixed-text prep plans, follow-ups and recruiter replies are approved by default

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed (decided by Paul, 2026-12-10, relayed by the orchestrator) · **Date:** 2026-12-10

## Context
ADR-0043 let Paul's rules approve interview prep plans and follow-up nudges, each off until he
saved a rule. Replies to graded recruiter email (REC-002, `recruiterReplyPackage`) could never be
rule-approved: ADR-0043 item 5 kept every reply that isn't a nudge manual.

Paul decided this on 2026-12-10:

> "When there's drafted answers, that's when it would need my approval, which should just be one
> click. It should just be a review and one click. Nothing overcomplicated and nothing adding more
> work to my end. Other than that, when it's using generic information that's already been
> provided in my user profile or from my resume, it should just automatically apply without me
> having to intervene."

ADR-0050 applies that to application packages. These three kinds are the rest of the Queue's
fixed text: Northstar drafts nothing in them.
- **A prep plan** is times on Northstar's own calendar (ADR-0031).
- **A nudge** is one of `NUDGE_SENTENCES`.
- **A recruiter reply** is a greeting, "Thank you for reaching out." and one
  `RECRUITER_REPLY_SENTENCES` sentence chosen by the email's grade.

None states a fact about Paul, and the two replies only reach Gmail drafts (ADR-0025); he presses
Send himself.

## Decision
This amends ADR-0043 items 1, 2, 4 and 5.

1. **A built-in rule per kind, on by default.** `prep_plan`, `follow_up_nudge` and a new kind,
   `recruiter_reply`, each have a built-in rule with no policy set, as ADR-0050's "Your profile
   only" does:

   | Kind | Rule name | Daily limit | Pause switch |
   |---|---|---|---|
   | `prep_plan` | Prep plans by default | 5 | `agent:auto-prep-plan` |
   | `follow_up_nudge` | Follow-ups by default | 10 | `agent:auto-follow-up` |
   | `recruiter_reply` | Recruiter replies by default | 10 | `agent:auto-recruiter-reply` |

   - A switch with no row is on.
   - A rule Paul saved for the kind is tried first, with his limit. The built-in rule applies only
     when he saved none, and never once his own rule's daily limit is reached.
   - A paused switch keeps the kind waiting, his own rule included: off means off.
   - `answer` stays off by default (ADR-0046): an answer is drafted text.
2. **Recruiter replies are eligible only from storage.** `fileReplyDraft` marks an `email_reply`
   eligible as `recruiter_reply` inside its own transaction, never on a producer's word. All of
   these must hold:
   - the stored message has a `recruiter_grade`;
   - its current letter is A, B, C or D (Paul's newest regrade, else the weighted grade, else the
     grade);
   - the body is exactly the greeting, "Thank you for reaching out." and that letter's sentence;
   - the reply cites nothing, asks nothing and has no Reply-To on another domain.

   A reply that is a nudge stays the nudge kind, decided first, as before.
3. **The database keeps the backstop** (migration 0158).
   - `approval_decision_policy_fields` allows no policy set only under the three names above and
     ADR-0050's.
   - A deferred `approval_policy_builtin_check` refuses, at commit, a built-in decision of another
     request kind or under a paused switch.
   - `approval_policy_nudge_check` accepts a policy-approved reply only in the fixed shape of its
     rule's kind: a saved rule's kind is read from the stored set, a built-in rule's from its name.
     The shapes are the nudge, unchanged, and the recruiter reply tied to the stored letter. Both
     patterns are held equal to the domain's builders by a test.
4. **Unchanged:** the 2-minute undo, `declined_before`, `verifyApproval`, `funnel drafts` as the
   only writer of Gmail drafts, and the manual kinds of ADR-0043 item 5 (every other reply
   included).

## Alternatives considered
- **Save default rules into Paul's policy set:** the Gate would write his rules without his
  action, and a set saved before this change would read as off. A built-in rule beside his set
  keeps his set his.
- **A feature setting per kind instead of a kill switch:** it needs a migration per key and reads
  differently from ADR-0050. A kill switch is the same off switch for all four built-in rules, and
  Status already lists them.
- **Leave recruiter replies manual:** each is a fixed sentence chosen by code from a stored grade,
  so it is the generic text Paul described.

## Consequences
- + Prep plans, nudges and recruiter replies stop waiting for a tap. Each can still be undone for
  2 minutes, and each decision names its rule in the feed.
- + Paul turns any of them off in Settings or on Status.
- − The recruiter sentences now live twice, in `packages/domain` and in the commit-time trigger's
  pattern. A test reads the migration and holds them equal.
- − A recruiter reply goes to whoever sent the email. That is the sender a reply always answers,
  and it is only a draft Paul sends himself.
