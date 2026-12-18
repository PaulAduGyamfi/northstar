# NS-463: Name the saved answers a general filler job waits on

Status: in progress (#1177)
Parent: #794 (found by NS-459's fill-only run after NS-462, #1176)
Requirements: ANS-001, APPLY-004, OBS-001

## Why

The first Ashby form now reads fully, but it stops before approval as `unmapped_required` and
nothing says which questions are missing. For a Greenhouse form, `missingSettingsForApplication`
names each saved answer the package waits on, and the application page lists them, linked to
"Answers for application forms". For a general filler job (Ashby, career sites) it answers
nothing, because it reads only Greenhouse's stored assembly. The same gap leaves fill-only's row
with a bare `unmapped_required`.

## Behavior

- `missingSettingsForApplication` also covers a queued general filler job. When the job's stored
  page and the producer's inputs are there, it maps the page as the producer does (`codePicks`,
  `checkFieldMap`, through `genericMissingSettings` in `generic.ts`).
- For each required field still unmapped, it asks `answerFactual` about the field's label. When the
  answer is `no_setting`, `no_qualifier` or `form_mismatch`, it gives that canonical question's
  setting key once, with the reason.
- A negated or disguised label is never asked about, as `genericDraftable` already rules.
- Only keys and reasons cross: never a label, value or qualifier, the same rule as Greenhouse.
- Fill-only, after a prepare stop for Paul, prints those keys and how many questions the
  application page lets him answer for this job as the row's cause (`missing:linkedin_url; type:2`,
  say). The two can overlap: a question a saved answer covers is also one he may answer on the page.
- The API and the web page are unchanged: they already show `settings` for any job.

## Acceptance criteria

- On a synthetic stored generic page, a required LinkedIn box with no saved answer gives
  `linkedin_url` / `no_setting`. A required work-authorization question with no country it can
  read gives `work_authorization` / `no_qualifier`.
- A question that isn't factual, or one already answered, gives nothing.
- A Greenhouse job's answer is unchanged.
- Fill-only's cause for such a stop names the keys and the count (a worker test).

## Out of scope

- New saved answers, such as current company or job title, and filling a "this role's location"
  work-authorization question from the job's place. Each gets its own issue.
