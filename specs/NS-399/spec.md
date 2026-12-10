# NS-399: The general form filler fills a Yes or No into the one choice that starts with it

Status: approved (Paul chose option 1 on #836, 2026-12-10; autonomous lane, ADR-0016)
Requirements: ANS-001, APPLY-002
Parent: #812 (NS-388). Rules that apply: ADR-0047 (amends ADR-0034 item 4), `.claude/rules/gateways.md`.

## Why
NS-388 fills a factual Yes or No into "Yes, I am authorized…" on the Greenhouse path. The general
filler kept ADR-0034 item 4's equal-only rule, so the same question stops there (`no_option`).

## Behavior
- `optionFor` (`packages/pipeline/src/generic.ts`): an equal option first. Otherwise, for a
  setting key only, the option `yesNoOption` picks from the field's own options.
- `resolves` (`packages/db/src/generic-package-approval.ts`): a setting is accepted with an equal
  value, or with the option `yesNoOption` picks from that field's own first-page options at the
  package's own index. A later-page value stays equal-only.
- The test "never picks an option that only contains the answer" keeps its promise with an option
  that only contains Yes ("I said yes, I am authorized"). Its old options ("Yes, I am authorized",
  "No") now fill by the new rule, and a new test pins that.
- Every value still counts as `new`.

## Acceptance criteria
- [x] A generic form's "Yes, I am authorized…" is filled from a Yes setting.
- [x] An option that only contains Yes is never picked.
- [x] A banked answer is never matched by a choice's first word: an answer key goes only into a
      free-text field, and the rule runs only for a setting key.
- [x] The Gate files a package with such a pick, and refuses one whose index or value isn't the
      rule's pick.
- [x] A later-page value stays equal-only.

## Out of scope
The deterministic path (done in NS-388), the qualifier list, and No answers. No migration.
