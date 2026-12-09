# ADR-0043 — Auto-approve rules for prep plans, banked answers and follow-up nudges

(Answers are decided here but not built yet: see item 7.)

**Status:** Proposed (records Paul's decision of 2026-12-09; agent, under ADR-0016) · **Date:** 2026-12-09

## Context
Today only an application package can be approved by one of Paul's rules. ADR-0017 item 8 says so,
`AUTO_APPROVABLE` in `packages/domain/src/approval.ts` holds only `application_package`, and the
decision trigger (`0016`, latest version in migration 0057) refuses a policy decision on any
other kind. Every interview prep plan, drafted answer and follow-up nudge waits in To approve.

On 2026-12-09 Paul allowed his auto-approve rules to cover three more kinds of low-risk work
(issue #714, NS-352, relayed from his chat answer that day). What approving each one does:
- **An interview prep plan** writes blocks only to the Northstar calendar Northstar created
  (ADR-0031). The insert uses `sendUpdates=none`, so nobody is invited and nothing is sent.
- **A drafted answer** is banked for reuse. It never leaves Northstar by itself: it goes out only
  inside an application package, which the Gate checks again.
- **A follow-up nudge** is a fixed sentence (`NUDGE_SENTENCES`). Approving it only puts it in
  Gmail drafts (ADR-0025, `funnel drafts`). Paul still presses Send himself.

He kept the rest manual:
- every other email reply;
- vault reveals;
- account creation;
- outreach, profile changes and growth plans.

## Decision
This amends ADR-0002 item 2 (the default stays "everything requires a human") and ADR-0017
item 8.

1. **New rule kinds, each off by default.** A `PolicyRule` is one of these:
   - the existing `application_package` rule, unchanged;
   - `prep_plan`;
   - `follow_up_nudge`;
   - later, `answer` (item 7).

   A rule of a new kind has a name and an optional `maxPerDay` (1–25). It has no other condition:
   which requests qualify is decided by the Gate (item 2), never by the rule. With no rule of a
   kind, every request of that kind waits for Paul, as today. Rules still live in one whole
   `approval_policy_set` (ADR-0017 item 7).
2. **The Gate derives eligibility from storage, never from the producer.** NS-249's rule stands:
   no caller hands the Gate facts. Eligibility comes from the write path that files the request,
   checked inside its own transaction:
   - **`prep_plan`:** only through `requestPrepPlanApproval`. It already files only a stored
     proposal of a current interview Paul confirmed.
   - **`follow_up_nudge`:** only an `email_reply` filed by `fileReplyDraft` whose stored body is
     exactly a nudge: an optional plain first name, one of `NUDGE_SENTENCES` and "Thank you."
     (`nudgeBody`). It must also have:
     - no cites and no follow-ups;
     - no Reply-To on another domain;
     - a recipient on one of the company's own domains Paul entered (`company_domain`), so no
       caller can point a nudge elsewhere;
     - a message linked to an application in a nudge stage, with the company's own domain vouching
       for the sender (`verified_by = 'company'`, NS-345).

     Any other email reply is never eligible, whatever the rules say.
3. **Everything else about a policy decision is unchanged:**
   - the 2-minute undo window;
   - the feed line ("Auto-approved by policy; it can be undone until it takes effect");
   - `declined_before`: a subject Paul rejected, undid or withdrew always waits for him;
   - `verifyApproval` at the gateway.

   `maxPerDay` counts today's live policy approvals of that rule's kind only, under the
   candidate's row lock, as NS-326 does for packages.
4. **The database keeps a backstop.** Migration 0132 replaces the decision trigger's kind check. A
   policy decision is allowed on `application_package`, `prep_plan` and `email_reply`; any other
   kind (answers included, until item 7 is built) is refused as before.

   A reply's draft row is written after its request, in the same transaction, so the trigger can't
   see the body when the decision goes in. A deferred constraint trigger
   (`approval_policy_nudge_check`) checks at commit instead. A policy-approved email reply must
   have a stored draft that:
   - is exactly a nudge (the pattern `isNudgeBody` accepts, held equal by a test);
   - cites nothing and asks nothing;
   - has no Reply-To on another domain;
   - goes to an address on one of the company's own domains and answers an email that domain
     vouched for, on an application in a nudge stage.

   Otherwise the whole filing rolls back.

   A prep plan has no database-side eligibility check beyond its kind: only
   `requestPrepPlanApproval` marks one eligible. It files from a stored proposal of a confirmed,
   current interview, and the plan writes only to Northstar's own calendar.
5. **Never auto-approvable, whatever the rules:**
   - `vault_reveal` (never filed through the queue at all);
   - any `email_reply` that isn't a nudge;
   - `outreach`, `profile_fix` and `growth_plan`;
   - account creation (a package's `newAccount` fact still fails every rule).
6. **In the app:** Settings → "Send applications for me" gets one switch per kind, each saying
   what approving it does and that the 2-minute undo holds. The API keeps the set whole: saving
   one kind's rule keeps the other kinds' rules.

7. **Answers come later.** Paul allowed rules to bank drafted answers. That isn't built yet, because
   banking needs Paul's own approval today (`saveApprovedAnswer` refuses a policy's). Lifting that
   is safe only once the Gate itself re-checks, in the filing transaction, that the answer quotes
   the approved stories and current resume lines it cites. Otherwise any caller could file text
   citing one approved story and have it banked and reused. Until then an answer rule can't be
   saved (`AUTO_KINDS` leaves it out) and the trigger refuses a policy decision on an answer.

   Decided now for when it is built (Paul, 2026-12-09: "whatever is best"): an answer a rule
   banked counts as `new` for a package rule, never `bank_exact` or `bank_high_confidence`. Only
   an answer Paul approved himself earns reuse credit. So no answer nobody read can help an
   application go out without him.

## Alternatives considered
- **Let producers pass eligibility facts:** simpler, but it undoes NS-249. Any code that can file
  a request could then mark it auto-approvable.
- **Conditions on the new rules (e.g. a minimum number of cited stories):** Paul asked for these
  kinds as a whole, and the Gate's eligibility already holds them to their safe shape. Conditions
  can come later if he wants them.
- **Approve nudges by the recipient's domain alone:** the body is what makes a nudge safe. A
  check on the body pins it to the fixed sentence.

## Consequences
- + Fewer taps for work that sends nothing by itself or, for nudges, only fills a draft.
- + Each kind can be undone for 2 minutes, and each decision names its rule in the feed.
- − Answers still wait for Paul until item 7's check exists.
- − The nudge's text lives twice, in `isNudgeBody` and the commit-time trigger's pattern. A test
  reads the migration and holds them equal.

## Open questions
- For item 7: whether Paul wants a minimum number of cited stories.
