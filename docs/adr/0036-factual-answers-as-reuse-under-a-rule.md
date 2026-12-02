# ADR-0036 — A factual answer from Paul's settings may count as reuse, when a rule says so

**Status:** Proposed · **Date:** 2026-12-02 · **Amends:** APPLY-004's "all answers from bank or
high-confidence" condition (`answers_reused`, `packages/domain/src/approval.ts`)

## Context
Almost every application form asks factual questions: work authorization, sponsorship, location,
start date. Northstar answers them from Paul's stored settings (NS-141, ANS-001, `answerFactual`).

The Gate counts every answer without a verified bank claim as `new`, in `derivePackage`
(`packages/db/src/package-approval.ts`). The producer's `bankSource` agrees, because a settings
answer is "marked for review". So `answers_reused` fails on nearly every package, and no policy can
approve one (`specs/NS-316/auto-policy.md`, gap 3).

A settings answer is not new text. Paul wrote the value himself in Settings → Answers. Code picks
which setting answers a question (`matchQuestion`, never the model), and the answer is the value
in the field's own form (Yes or No, a number, a date). What a reviewer would check is whether the
question really is the one the setting answers. Code can check that, under rules the bank already
uses.

## Decision
1. **A new answer source, `setting`,** joins `PackageFacts.answers[].source`, beside `bank_exact`,
   `bank_high_confidence` and `new`.
2. **The Gate decides it itself, from stored records.** A field counts as `setting` only when all
   of these hold:
   - the stored form's label for that field matches a **factual** canonical question by code
     (`matchQuestion` / `classifyQuestion`). The match must be exact or of high confidence
     (`REUSE_HIGH_CONFIDENCE`), never a model's pick (`confirmedBy: "model"`);
   - the label is not flagged by `isNegatedQuestion` or `isDisguisedLabel`, and every word in it
     comes from the canonical wording, its examples or `KNOWN_FILLER` (`isKnownWording`), as for
     `bank_high_confidence`;
   - for a keyed field (work authorization, years of experience, previously employed), the
     qualifier is found as a whole word in the label, as `answerFactual` requires;
   - the package's value is exactly what `answerFactual` gives from the newest stored setting;
   - for a choice field, that value is exactly one of the stored form's options.

   Anything else is `new`.
3. **A rule flag, `allowSettingAnswers`** (default false), joins `PolicyRule`. `evaluatePolicies`
   counts `setting` as reused only under a rule that sets it. Existing stored rules parse with it
   false, so nothing changes until Paul turns it on.
4. **Some fields never count:**
   - `salary_expectation`, because it commits Paul to a number;
   - any APPLY-012 sensitive field: gender, race, veteran or disability status. These have no
     setting today, so they fail closed anyway.

   Sponsorship and work authorization do count: they are the most common factual questions, and
   Paul sets them explicitly.
5. **The producer mirrors it.** `bankSource` gives `setting` under the same rule (shared code in
   `packages/domain`), so the Queue and the Gate say the same thing. The Gate's own reading wins.
6. **Observability.** The policy decision's feed line already names the rule. The
   `approval.request` span gets the count of `setting` answers.

## Alternatives considered
- **Count every settings answer as reuse:** simpler, but a negated, disguised or mismatched label
  ("Do you NOT require sponsorship?") would then auto-submit the wrong answer. Rejected.
- **Treat settings answers as `bank_exact`:** it hides what they are in the facts and the feed, and
  rules couldn't tell them apart. Rejected.
- **Bank each factual answer through the Queue first:** Paul would approve "Yes" to "Are you
  authorized…" once per wording. That is safe but slow, and it duplicates what Settings already
  holds.

## Consequences
- + With ADR-0035, a strong match whose questions were all sent before and are all factual or
  banked can go by policy. That is the hands-free path Paul chose.
- + The checks are the ones the bank already relies on (NS-249 to NS-278), so their tests carry
  over.
- − A setting Paul got wrong goes out without review on every matching form until he fixes it.
  Settings → Answers should say that, in words.
- − `PackageFacts` and `PolicyRule` both change shape. Stored policy rows need the flag's default
  when read, and the Zod schemas change in one PR.
- This changes nothing for a rule without the flag.
