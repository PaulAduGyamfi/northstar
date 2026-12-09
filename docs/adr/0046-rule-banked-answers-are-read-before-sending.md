# ADR-0046 — Answers a rule banked are read before an application sends them

**Status:** Accepted (Paul, 2026-12-09: option (a), given in chat with the orchestrator, and his
go-ahead for NS-365 in the session building it) · **Date:** 2026-12-09

Amends ADR-0043 items 4 and 7. NS-365 builds them.

## Context
ADR-0043 item 7 let a rule bank a drafted answer once the Gate itself re-checks the answer's
quotes in the filing transaction. NS-365 builds that check: every sentence cites an approved
story's four parts or a current resume line, with a verbatim quote of at least two words, and
every capitalised name and every number comes from what it cites. The database holds the same
quote rule at commit (`answer_grounding_ok`, migration 0137).

The security review of NS-365 found what the check can't do. It proves names and numbers, not
the claim. "I designed and owned the whole payments platform" passes when it cites "built
checkout retries": every word there is lower-case. Such an answer would be banked unread. ADR-0043
already scores a rule-banked answer `new`, so a package using it still waits for Paul. But two
ways to approve a package never show its answers: the notification's Approve page (ADR-0041) and a
batch from "Decide several at once". So unread, partly invented words could reach an employer with
one tap.

## Decision
1. **A package sending a rule-banked answer is approved only on its own Queue card, after its
   answers are shown there.** The Queue marks it (`readAnswersFirst` on `GET /approvals`), says why
   on the card, and keeps Approve (and the `a` key) off until "Show the answers" has shown them.
2. **Never in a batch, never from the notification, never unread.** `POST /approvals/decide`
   refuses one in a batch (`approve_alone_answers`), and refuses it alone (`read_answers_first`)
   until the API itself has served its answers (`GET /approvals/package` or
   `/approvals/generic-package`, remembered in memory for 30 minutes), so the page's hold on
   Approve isn't the only guard; "Decide several at once" doesn't list it. `POST /approvals/approve`
   sends it to To approve (`approve_in_queue`), as it does an any-career-site application.
3. **How a package is known to send one.** A stored package doesn't record which bank answer filled
   a field, so the Gate reads what it sends: any text in the package equal to a rule-banked answer
   (short or long), its company slot filled for the application's company as the Gate fills it
   (`ruleBankedAnswerPackages`, `packages/db`). A failed read fails the Queue rather than show a
   card without the mark.
4. **One grounding rule in the database.** ADR-0043 item 4's backstop now covers answers: the
   deferred `approval_policy_answer_check` refuses, at commit, a policy approval of an answer that
   isn't a Gate-filed draft (`actor = 'system'`) whose stored grounding passes
   `answer_grounding_ok` (which also refuses any draft with a long text: only the short text is
   checked sentence by sentence). The Gate's code calls the same function before it files a policy
   decision, so a draft the code passes but the database would refuse waits for Paul instead of
   rolling the filing back.
5. Unchanged: the answer rule is off until Paul saves it; a rule-banked answer is `new` for any
   package rule (ADR-0043 item 7); a typed or edited answer is never rule-approved; the 2-minute
   undo holds.

## Alternatives considered
- **(b) Accept the risk and record it.** Fewer taps, but an unread claim could go out under Paul's
  name, which the product rules forbid ("Approval is architecture").
- **Check claims as well as names and numbers.** Plain code can't tell a true lower-case claim from
  an invented one; a model doing it would be a model's word as evidence (ADR-0004).
- **Store which bank answer filled each field.** Exact, but it changes the package's shape and hash
  for every producer; matching the text needs no change to the package and catches a producer that
  forgot to claim.

## Consequences
- + No answer nobody has read reaches an employer: Paul reads it on the card before the one tap.
- + The code and the database share one quote rule, so a grounded draft is never lost.
- − A package with a rule-banked answer takes a card and a "Show the answers" tap, even from a
  notification.
- − Matching by text depends on the Gate's `fill`; a package whose answer was changed by Paul's edit
  no longer matches, which is right: he wrote the edit.

## Open questions
- ADR-0043's: whether Paul wants a minimum number of cited stories for the answer rule.
