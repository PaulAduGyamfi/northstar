# ADR-0047 — The general form filler fills a Yes or No into the one choice that starts with it

**Status:** Accepted (Paul, 2026-12-10, in chat with the orchestrator: "Yes, same rule
(Recommended)", recorded on #836) · **Date:** 2026-12-10

Amends ADR-0034 item 4, for a Yes or No answer from a factual setting only. NS-399 builds it.

## Context
ADR-0034 item 4 lets a general-filler choice take an option only when the option's normalized
label equals the value, and says containment never counts. A Yes setting therefore can't fill
"Yes, I am authorized to work in the US", and the package stops at that required question
(`no_option`).

NS-388 (#812, ANS-001) gave the Greenhouse path a strict rule for this, `yesNoOption`
(`packages/domain`, `yes-no-option.ts`). It was kept out of the general filler because of item 4.
#836 put the choice to Paul, and he picked option 1: use the same rule here.

## Decision
1. For a value from a factual setting that is exactly Yes or No, when no option equals it,
   `optionFor` (`packages/pipeline`, `generic.ts`) may take the option `yesNoOption` picks from
   the field's own options. Its rules are unchanged from NS-388:
   - the whole word, then the end of the label, `,` `.` `:` `–` `—`, or `-` with a space after it;
   - exactly one option starts with that word, counting a full-width twin;
   - no option with hidden or lookalike characters (`isDisguisedLabel`);
   - nothing after the mark that is negated (`isNegatedQuestion`) or qualifies the answer
     (`but`, `unless`, `pending`, `sponsorship`, a second Yes or No, and the rest of its list).
2. The Gate's own check of a general package (`resolves`, `requestGenericPackageApproval`)
   accepts a stored Yes or No setting with such a value only when `yesNoOption`, run on that
   field's options in the package's first page, picks the very index the package names, and the
   value is that option's text. The Yes or No comes from the stored setting, never the package. The
   options are the producer's copy of the page, not something the Gate reads on its own: what holds
   them to the real form is the package hash Paul approves (`genericPackageSha256` covers the page)
   and `submitGeneric`'s check that the live form's field list hashes to the approved one
   (`fieldListSha256`) before anything is typed. A later-page value has no options and stays
   equal-only.
3. A banked answer, a contact detail and every other kind of value stay equal-only.
4. Every value still counts as `new`, so no rule approves such a package; Paul reads it in To
   approve.
5. Containment still never counts. ADR-0034's "No, I am authorized to work in the United States"
   example still never matches "United States", and "I said yes" never matches Yes.

## Alternatives considered
- Keep the general filler equal-only (option 2 on #836): such a form stops and Paul fills the
  question himself. Paul chose not to.
- A looser rule (any option containing Yes): refused. It would let an employer's clause speak
  for Paul.

## Consequences
- Fewer general-filler packages stop at a Yes or No question.
- The producer and the Gate share one rule, so a value one picks is never refused by the other.
- The qualifier list is a denylist: an employer clause it misses can still be filled. Paul's
  review in To approve is the backstop, so every such value must stay `new`.
- A No answer rarely fills, since a No choice that explains itself is negated after the word.
