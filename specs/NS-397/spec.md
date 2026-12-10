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

**Each wording is the broad question,** about Paul himself in general, never one employer. So one
answer serves every form.
- A form asking about one employer's own people ("a relative of an employee of Example") matches
  none of them, and stays Paul's to answer.
- A factual answer still counts as `new`, so a package that uses one waits for Paul in To approve.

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
