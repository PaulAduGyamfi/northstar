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
  - the word is whole and followed only by the end of the label or a `,` `.` `:` `-` `–` `—`;
  - exactly one option starts with Yes or No in that way and has the answer's word, counted
    before any other check, so two such options refuse;
  - the option has no hidden or lookalike characters (`isDisguisedLabel`), and what follows the
    word is not negated (`isNegatedQuestion`), so "Yes, but I do not…" refuses;
  - never containment: "Not yes", "Yesterday", "Yes I am" (no punctuation) and "No, but…" for
    Yes never match.
- It is used only after an exact match fails, and only for an answer from Paul's factual
  settings, never a banked answer:
  - by the deterministic producer (`assemblePackage`);
  - by the general filler's map (`optionFor`).
- The Gate's check of a general package's setting value (`resolves`,
  `requestGenericPackageApproval`) accepts the stored setting with either an equal value or the
  option this same rule picks from the field's own options at that index. A later-page value has
  no options and stays equal-only.
- The deterministic Gate doesn't check a factual value against a setting today (every factual
  answer counts as `new`, and Paul reads it), so nothing changes there.

## Acceptance criteria

- [ ] "Yes, I am authorized to work in the US" is filled from a Yes setting, in both producers.
- [ ] Two options starting with Yes refuse.
- [ ] A negated or disguised option refuses.
- [ ] "Yesterday", "Not yes", "Yes I am" and "No, but…" (for Yes) never match.
- [ ] The Gate files a general package with such an option and refuses one whose option the rule
      doesn't pick.

## Out of scope

Other factual kinds (numbers, places), banked answers, and changing the exact-match path. No
migration.
