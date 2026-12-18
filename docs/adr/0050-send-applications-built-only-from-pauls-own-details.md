# ADR-0050 — Send applications built only from Paul's own details without asking

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed (decided by Paul, 2026-12-10, relayed by the orchestrator) · **Date:** 2026-12-10

## Context
Today every application package waits in To approve unless Paul has saved a "Send applications
for me" rule. The rule also has two floors from ADR-0002 and APPLY-003:
- **Known adapter and seen form.** It needs a known adapter and a form sent before.
- **Factual answers count as new.** A factual answer from his settings counts as `new` and never
  approves.

General filler packages (ADR-0034 item 9), Ashby pages and Oracle sites never pass: every value
there counts `new`. So Paul approves each application by hand, even when every value is his own
contact details, his settings, answers he already approved and the resume code built from his
resume.

Paul decided this on 2026-12-10:

> "When there's drafted answers, that's when it would need my approval, which should just be one
> click. It should just be a review and one click. Nothing overcomplicated and nothing adding more
> work to my end. Other than that, when it's using generic information that's already been
> provided in my user profile or from my resume, it should just automatically apply without me
> having to intervene."

It serves APPLY-003 and APPLY-004 and amends how ADR-0002, ADR-0034, ADR-0043 and ADR-0046 apply
them to application packages.

## Decision
1. **A built-in rule, "Your profile only".** The Gate approves an application package by itself
   when every value it sends is something Paul already stored or approved. It decides this from
   storage (read as the package is filed, then decided in `requestOnce`'s transaction), never
   from the producer's word. Each value must be one of these:
   - his contact details, or a part of his postal address;
   - a factual setting from "Answers for application forms";
   - an answer he approved himself: a banked answer whose approval decision was his
     (`decided_by = 'user'`), or his approved answer for this application's own question;
   - the resume built from his resume by plain code (never one Claude reworded: the existing
     `reworded_resume` check holds);
   - his own cover letter or a file he added for this application (never a drafted letter).

   For a general filler page, each first-page value must also be the one the Gate's own reading of
   that field's label gives. A contact detail is read with `contactFieldOf`, a setting with
   `answerFactual` plus NS-277's known wording, and a banked answer with `labelReuse`. A setting
   asked about someone else ("Is your spouse authorized…") never counts. Since NS-416 a Greenhouse
   package's factual value is held to the same reading: `answerFactual` over the stored form's own
   label, NS-277's known wording, and exactly the value assembly gives (the choice equal to the
   answer, else the one `yesNoOption` picks). The producer names nothing for it. The Gate records this as
   the fact `profileOnly`. It is absent in facts stored before this
   decision, and absent counts as false.
2. **It covers every kind of site the pipeline prepares.** That means Greenhouse and the general
   filler (career sites and Ashby). An Oracle package qualifies by its values too, but its
   sign-in accepts the site's terms, so it waits under item 3. For this rule only, it drops two
   floors:
   - the APPLY-003 floor (a known adapter and a form sent before);
   - "factual settings count as new" (ADR-0002, ADR-0034 item 9).

   Paul's own rules keep both floors, unchanged.
3. **These still wait for Paul's one review and one Approve.** Each makes `profileOnly` false or
   keeps its existing reason:
   - anything Northstar drafted: an answer still waiting, a drafted cover letter, a reworded
     resume, or an answer a rule banked (ADR-0046);
   - a package that makes or signs in to an account, or accepts a site's terms: an `account` part,
     or an Oracle part, whose sign-in ticks the site's terms box;
   - a later-page value that needs his tick (ADR-0034 item 6);
   - a round of an application he rejected, undid or withdrew before (`declined_before`), or one
     once offered "apply on the job site yourself" (`offered_by_hand`).
4. **On by default, with one off switch.** The rule is on unless Paul pauses the switch
   `agent:profile-send` ("Sending applications made only from your details"). He can pause it on
   Status, or (since NS-416) on Settings → "Send applications for me", which flips the same switch. The Gate checks the switch in the filing
   transaction, so a pause holds for every package filed after it.
5. **The database checks the decision too.** A policy decision whose rule name is the built-in
   rule's needs all of these:
   - no policy set;
   - an `application_package` request whose stored facts say `profileOnly: true` and no new
     account;
   - the switch not paused;
   - no "apply on the job site yourself" stop ever recorded for its application (the same codes
     as `applicationOfferedByHand`).

   A deferred constraint trigger, `approval_policy_profile_check`, checks this at commit, on the
   pattern of `approval_policy_nudge_check` and `approval_policy_answer_check`. Code and database
   agree. `approval_decision`'s CHECK lets a policy decision have no policy set only under that
   rule name.
6. **The Apply Gateway sends only this rule's general filler packages.** `submitGeneric` still
   refuses a policy decision, except one under this rule's name with no account step and no
   Oracle part (ADR-0034 item 9 is amended for it alone).
7. **Guards that stay:**
   - the 2-minute undo window and the "Application sent" push;
   - `auto_apply`, the adapter switches, breakers and posting liveness;
   - APPLY-007's 25 a day and Paul's queue cap;
   - the queue band.

   The rule's own daily limit is 25 (`PROFILE_RULE_MAX_PER_DAY`), counted with today's other
   package approvals by a policy.
8. **Every auto-approval says so.** The approval's feed line, which the application's timeline
   shows too, says "Approved automatically: every answer came from your profile". The orchestrator
   asked for "Sent", but the line is written when the Gate approves, before anything is sent. The
   "Application sent" push says when it goes.

9. **Paul can stop each one from Activity (NS-416).** Activity lists every application a rule
   approved that is still inside its two-minute undo window (`readUndoableAutoApprovals`, the API's
   `GET /approvals/auto-approved`), each with its job, why it is going and a countdown. Undo is
   the Queue's own `POST /approvals/undo`, so the Gate checks it again. An undone package waits for
   him in To approve.
10. **An Oracle package still waits, and ticking is one click (NS-416).** Its sections' settings
    need Paul's tick (item 3), and a package with none ticked would only stop at the employer's
    questions after Northstar emailed him a code. So the rule never sends one. Instead To approve
    offers "Add them and approve": his tick files the edited package and approves it as his own
    decision, in one press, with the same undo window and the Queue's server-side checks.

## Alternatives considered
- **A new kind of rule saved in the policy set.** A saved set without it would turn it off, and
  Paul wants it on with no setup.
- **A feature setting (ADR-0035).** The Gate in `packages/db` and the database's own check can't
  read the settings file's starting value. A switch whose missing row means "on" reads the same
  everywhere.
- **Keeping the APPLY-003 floor for this rule.** It would never fire on a general filler page, an
  Ashby page or a first-time form, which is most of what Paul applies to.

## Consequences
- An application made only from Paul's details goes out with no tap. He sees it in the feed and
  gets the "Application sent" push. The 2-minute undo window still holds in the Gate, but no page
  shows a live auto-approval to undo yet: until one does (NS-407's next slice), his guards are the
  switch and `auto_apply`. Pausing the switch stops new auto-approvals only; one already made goes
  out unless `auto_apply` is paused.
- A daily limit Paul set on his own rule binds this rule too: once his rule reached it, the
  built-in rule sends nothing more that day.
- Values on later pages are placed at run time by the worker's own code mapper
  (`mapStoredLaterPage`: `codePicks` and `checkFieldMap`, the same label rules as the producer,
  NS-277's wording included). The Gate checks only that each value is one Paul stored. This rule
  trusts that plain code, never a model or the producer's word.
- An application Paul made entirely outside Northstar (not through a by-hand stop or a handoff)
  is unknown to it. Before this rule, a general filler package always waited in To approve. Now
  one built from his details can go out for a job he already applied to elsewhere.
- Every new value source must be listed in item 1 or it keeps a package waiting. The default
  stays "wait".
- The producer can't make a package qualify: the Gate re-derives every value, and the database
  re-checks the stored facts and the switch.
- Open question: a value Paul stored by mistake now goes out unseen. The undo window and the
  switch are his guards.
