# NS-397: Factual answers for common eligibility questions

Issue: #835 (agent-filed, Parent: #817, robustness item from the Oracle recording). Requirements:
ANS-001 (factual answers from settings), APPLY-001. Rules: ADR-0017 (factual answers count as
`new`, so no rule approves them).

## Problem

While recording the Oracle form (#817, `specs/NS-391/recorded-oracle.md`, "Section 3"), Paul
answered its required Yes/No questions and asked for the answers to be reused on other jobs. The
question canon covers authorization, sponsorship and "worked here before", but not the eligibility
questions many forms ask in some wording. So a form asking them stops at `no_bank_answer` and
waits for Paul every time.

## Change

**Seven factual fields.** Each is Yes or No, with no qualifier, and is never defaulted:

| Field | Canonical wording |
|---|---|
| `age_18_or_older` | Are you at least 18 years of age? |
| `proof_of_age` | If hired, can you furnish proof of your age? |
| `recent_government_employment` | Have you been employed by a government agency in the last 5 years? |
| `prominent_public_position` | Have you, a family member or a close associate held a prominent public position in the last 5 years? |
| `government_contract` | Are you a party to any government contract? |
| `outside_work` | Do you have other paid or unpaid work that you plan to continue if hired? |
| `restrictive_covenant` | Are you bound by a non-compete agreement or other restrictive covenant? |

- **`packages/domain` (`question-canon.ts`):** the seven fields, each a canonical question with
  its common wordings. Every wording matches only its own question, which the catalog test checks.
- **`packages/profile` (`factual.ts`):** the fields are Yes/No, so `parseSettingValue` and
  `answerFactual` treat them like sponsorship.
- **`packages/db`:** `PROFILE_SETTING_FIELDS` gains them, and one migration widens
  `profile_setting_field_valid` (drop and re-add the CHECK; no data changes). The migration is
  generated only once the orchestrator gives this branch the migration lane.
- **`apps/api`:** no change. `/settings/answers` takes `FACTUAL_FIELDS` as they are.
- **`apps/web` (`answers.ts`):** "Answers for application forms" asks each one in everyday words,
  among the other questions.

**Each wording is the broad question,** about Paul himself in general, never one employer. Where
it says "in the last 5 years", that timeframe is part of what his answer means. So one answer
serves every form that asks the same thing. Paul confirmed it (2026-12-10): a question about
another number of years is a different question ("No those are different questions"), so it
waits for him.

**Known wording only (`KNOWN_WORDING_FIELDS`, `packages/domain`).** The matcher scores word
overlap. That alone would let these questions take Paul's answer to another question. Reviewers
found real examples:
- "Are you under 18?"
- "…at least 21…"
- "…in the last 10 years?"
- "…employed by Example Corp…"
- "Is your spouse bound by…"
- "…proof of your identity?"

So `answerFactual` answers these seven fields only when `isKnownWording` holds: every word of the
form's question must be a word of their own wordings, a filler word, or nothing. The rule sits in
`answerFactual`, so the Greenhouse producer, the general filler and the command all get it. The
general filler already checked it. Any other wording reads as `not_factual` and waits for Paul. A
test lists the reviewers' wordings, each left unanswered. The realistic wordings the Oracle form
uses are among the examples, so those are answered.

**Key words, and nothing about the employer (`fitsEligibility`).** Known words alone weren't
enough. The security re-review found "Have you worked for us within the past five years?":
every word is known, but it asks about the hiring company. So each of these questions must also:
- **Hold its own key words**, such as "government", "18", "age", "paid" or "non-compete".
- **Not point at the employer:** no "us", "our", "we" or "this".
- **Not say "for the last":** that means all of the span, which is another question.

The public-position answer covers Paul, his family and close associates. It fills only a question
that names family or associates, because a Yes true only of a relative would wrongly answer "Are
you a politically exposed person?".

**"A or B" questions answer a Yes only in their own exact wording (`YES_EXACT_FIELDS`).** Public
position (you, family or associates), paid or unpaid outside work, and a non-compete or other
covenant each join two things. A stored "No" is true of either part alone, so it answers any known
wording. A "Yes" may be true of only one part, so it answers only one of the question's own
wordings, exactly (`isExactWording`). Their narrower example wordings were dropped.

**"If hired,"** before a yes/no question is still a yes/no question (`IF_HIRED` in `render`). This
holds for every yes/no field, so "If hired, can you furnish proof of your age?" can be answered.

A factual answer still counts as `new`, so a package that uses one waits for Paul in To approve.

## Not changing

- No answer is stored for Paul. He saves his own in Settings once the fields exist. Agents never
  write his settings, and the repo holds no real answers.
- No Gate or policy change.

## Tests

- **domain:**
  - The catalog test (each wording matches only its own question).
  - Realistic form wordings reach each new question.
  - A question about one employer's people stays new.
- **profile:**
  - The database and canon field lists agree.
  - Each new field takes Yes or No only, with no qualifier.
  - A form's wording is answered from the stored setting, marked for review.
  - A missing setting is `no_setting`.
- **db:** a new field can be stored once the migration exists, and an unknown field is still
  refused.
- **web:** every factual question is asked once, and the plain-words and readability checks pass.
