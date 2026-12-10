# NS-388: Fill a Yes/No question whose choices start with Yes or No

Status: approved (autonomous lane, ADR-0016)
Requirements: ANS-001 (factual answers), APPLY-002
Parent: #812 (from #794 item 12). Rules: `.claude/rules/gateways.md`, ADR-0034 item 4.

## Why

A factual answer fills a choice only when it equals the option's label, case and spacing aside
(`pickChoice` in `packages/pipeline/src/assemble.ts`, `optionFor` in `generic.ts`). A "Yes"
setting can't fill "Yes, I am authorized to work in the US", so the package stops at that
required question and Paul fills it by hand.

## Behavior

- One rule in `packages/domain` (`yesNoOption`): for an answer that is exactly Yes or No, the
  one option whose label starts with that word. Its rules:
  - the word is whole and followed only by the end of the label or a `,` `.` `:` `–` `—`, or a
    `-` with a space or the end after it ("Yes-man" isn't Yes);
  - exactly one option starts with Yes or No in that way and has the answer's word, counted
    before any other check, so two such options refuse;
  - the option has no hidden or lookalike characters (`isDisguisedLabel`), and what follows the
    word is neither negated (`isNegatedQuestion`) nor qualified by a fixed list of words (`but`,
    `unless`, `only`, `pending`, `sponsorship`, `if`, a second Yes or No…), so "Yes, but I do
    not…" and "Yes, but I will require sponsorship" refuse (security review);
  - a full-width twin ("Ｙｅｓ, …") counts toward "two such options" but is never picked;
  - never containment: "Not yes", "Yesterday", "Yes I am" (no punctuation) and "No, but…" for
    Yes never match.
- The deterministic producer (`assemblePackage`) uses it only after an exact match fails, and only
  for an answer from Paul's factual settings, never a banked answer. The value still counts as
  `new` for every policy (`bankSource`), so Paul reads it in the Queue before it goes out.
- A No answer rarely fills: a No choice that explains itself ("No, I do not require
  sponsorship") is negated after the word, so it refuses and Paul answers it (a test pins this).
  Letting a No answer skip the negation check would also let "No, I am authorized" through, so
  that is Paul's call, not this ticket's.
- ADR-0037 (Accepted, not built yet) counts a choice as `setting` reuse only when the value is
  exactly what `answerFactual` gives. A value this rule picks never is, so it stays `new` then too.
- The deterministic Gate doesn't check a factual value against a setting today, so nothing
  changes there.

## Decision: the general filler is left out

ADR-0034 (Accepted) item 4 says a general-filler choice matches only when its normalized label
equals the value, and that containment never counts. A test holds it ("never picks an option that
only contains the answer"). Widening `optionFor` and the Gate's `resolves` would change an
accepted ADR and that test's assertion, so both stay as they are. #836 (`needs:paul`) asks Paul
whether to amend ADR-0034 for this rule.

## Acceptance criteria

- [x] "Yes, I am authorized to work in Canada" is filled from a Yes setting by `assemblePackage`.
- [x] Two options starting with Yes refuse.
- [x] A negated, qualified or disguised option refuses.
- [x] "Yesterday", "Not yes", "Yes I am" and "No, but…" (for Yes) never match.
- [x] A banked answer is never matched by a choice's first word.

## Out of scope

Other factual kinds (numbers, places), banked answers, the general filler (above), and changing
the exact-match path. No migration.
