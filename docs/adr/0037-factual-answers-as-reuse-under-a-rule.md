# ADR-0037 — A factual answer from Paul's settings may count as reuse, when a rule says so

**Status:** Accepted (Paul, 2026-12-02) · **Date:** 2026-12-02 · **Amends:** APPLY-004's "all answers from bank or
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
   - for a keyed field (work authorization, years of experience, previously employed), the label
     must be one of the canonical question's wordings or examples, with its `{country}`,
     `{skill}` or `{company}` slot filled by exactly one stored qualifier, in the case Paul
     stored it (`isExactWording` with the qualifier as the slot value). A high-confidence match
     isn't enough for a keyed field. A whole-word, case-blind match isn't either: a stored `US`
     would match the pronoun "us";
   - for an unkeyed field, a wording or example that has a slot never counts. For example, "Will
     you require sponsorship to work in {country}?" has a place in it that Paul's single answer
     doesn't name;
   - the match is a `matched` result, never `ambiguous` or `negated`;
   - the package's value is exactly what `answerFactual` gives from the newest stored setting;
   - for a choice field, that value is exactly one of the stored form's options, and that
     option's label is unique in the stored list.

   The Gate reads no producer claim for `setting`: it derives the answer itself from the
   stored setting and the stored form.

   Anything else is `new`.
3. **A rule list, `settingAnswers`**, joins `PolicyRule`: the canonical question ids this rule
   accepts as reuse, a subset of the allowlist in item 4. It defaults to `[]`.
   - `evaluatePolicies` counts a `setting` answer as reused only when its canonical id is on the
     rule's list. So Paul turns questions on one by one.
   - Stored rules read with `[]`, so nothing changes until he sets one.
   - `parsePolicySet`, used by the API, requires the list to be given explicitly.
4. **Only listed questions count.** A field counts as `setting` only when code's match is one of
   `SETTING_REUSE_IDS` (`packages/domain`). That is a fixed allowlist Paul decides when he accepts
   this ADR. It starts as `work-authorization`, `sponsorship`, `linkedin-url`, `portfolio-url` and
   `years-experience`.
   - Every other factual question is `new`, including any added to the canon later. That covers
     start date, notice period, relocation, work arrangement, current location and referral
     source, which are statements Paul may not want sent unseen.
   - APPLY-012's fields are gender, race, veteran and disability status, sponsorship and salary
     expectation. Salary and the four EEO fields are never on the list.
   - Sponsorship is on the list because APPLY-012 asks only that it be answered from an explicit
     setting, never inferred, and this rule keeps to that.
5. **The producer mirrors it.** `answerFactual` and `parseSettingValue` move to `packages/domain`,
   as the canon did in NS-249, so the Gate never imports `packages/profile`. `bankSource` gives
   `setting` under the same rule, so the Queue and the Gate say the same thing. The Gate's own
   reading wins.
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
- + With ADR-0036, a strong match whose questions were all sent before and are all factual or
  banked can go by policy. That is the hands-free path Paul chose.
- + The checks are the ones the bank already relies on (NS-249 to NS-278), so their tests carry
  over.
- − A setting Paul got wrong goes out without review on every matching form until he fixes it.
  Settings → Answers should say that, in words.
- − Facts are derived when the package is filed. A policy approval made before Paul changes a
  setting still submits the old value; the 2-minute undo window is the only stop. Open question:
  should changing a setting withdraw open policy approvals that used it (by `system`)? That is
  Gate work for its own ticket.
- − `PackageFacts` and `PolicyRule` both change shape. Stored policy rows need the list's default
  (`[]`) when read, and the Zod schemas change in one PR.
- This changes nothing for a rule without the flag.
