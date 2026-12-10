# NS-416: more of Paul's own details count for the "Your profile only" rule

Issue #983. Parent #794. Slice 2 of NS-407 (#970, merged in #973).

## Why
Paul, 2026-12-10: "when it's using generic information that's already been provided in my user
profile or from my resume, it should just automatically apply without me having to intervene."
Today the rule rarely fires on Greenhouse forms: a factual answer (work authorization,
sponsorship) keeps every such package waiting.

## Rules that apply
ADR-0002, ADR-0017, ADR-0034 item 6, ADR-0050 (amended here: items 1, 4, 9, 10), APPLY-003,
APPLY-004, UX-016 (undo over confirm).

## What changes
1. **Factual settings count on Greenhouse.** `derivePackage` (`packages/db`) counts a field as
   Paul's own when the Gate itself gives that value. It reads the stored form's label with
   `answerFactual` over his stored settings. Every word must be the question's own wording
   (`knownWording`), and a disguised label never counts. The value must be exactly what assembly
   gives: the equal choice, else `yesNoOption`'s. The producer's word is never used. Facts for
   Paul's own rules are unchanged (still `new`).
2. **Oracle.** It still waits. To approve's tick list gets "Add them and approve": one press files
   the tick and approves the edited package as Paul's own decision, through the Queue's own
   decide and undo.
3. **The switch** "Applications made only from your details" on Settings → "Send applications
   for me". It flips `agent:profile-send`, as Status does. With Status unreadable it says so and
   offers no button.
4. **Undo on Activity.** "Going out by themselves" lists the rule-approved applications still in
   their undo window (`readUndoableAutoApprovals`, `GET /approvals/auto-approved`), each with its
   job and a countdown, and offers Undo through `POST /approvals/undo`.
5. **Wording.** "Send applications for me" names both ways and drops the stale "settings answers
   still wait" line for the built-in rule.
6. **Tests with the rule on:** an account part (create and sign in), an Oracle part, a drafted
   letter and a rule-banked answer each still wait.

## Not in this slice
- An Oracle package approved by a rule.
- An undo push the moment a rule approves (a push already says an application was sent).
