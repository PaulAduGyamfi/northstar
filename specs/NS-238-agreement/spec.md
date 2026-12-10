# NS-238 item 4: How often the recruiter grade agrees with Paul's own letters

Status: in progress
Requirements: REC-001 · Issue #266 item 4 (parent #118)
Rules that apply: ADR-0004, ADR-0013 (recorded fixtures, replay by default), `.claude/rules/llm.md`,
AGENTS.md "Tests and evals" (real-mail cases only in `evals/**/private/`)

## Why
REC-001 sets a target for the recruiter grade: within one letter of Paul's own A–F letter on at
least 85% of 50 real recruiter emails. Grading runs in the mail loop (items 1–3), but nothing
measures that target yet. Paul needs one command that tells him whether the grader agrees with
him well enough to trust it.

## Behavior
- **The command.** `pnpm --filter evals eval agreement recruiter-grade [--live | --record]`
  reads Paul's labels from `evals/recruiter-extract/private/labels.jsonl` (gitignored). Each line
  is `{ "id", "email", "label": "A"–"F" }`.
- **Preferences.** Paul's search preferences come from
  `evals/recruiter-extract/private/preferences.json`, an object of field → text. Each field goes
  through `jobs prefs set`'s own check (`applyPreference`) from the defaults, so a bad value stops
  the run by field name.
- **Grading.** For each email it reads the facts with the `recruiter-extract` route, exactly as
  the mail loop does (`extractRecruiterFacts`, the check included). It then grades them with
  `gradeRecruiterMessage` and no learned weights, so it measures the grader's own letter: the one
  learning compares against.
- **Model calls.** Replay is the default: free and offline, from
  `evals/recruiter-extract/private/fixtures`. `--record` calls the real API once and saves
  fixtures there. `--live` calls it without saving. Both cost money and are Paul only.
- **Output.**
  - One line per label: its id, the grader's letter and Paul's.
  - A label the route couldn't read (refused, cut off, invalid, no fixture) says why, and counts
    as a disagreement.
  - Then one summary line: labels, exact matches, within one letter as a percentage, and whether
    the target is met.
  - It never prints an email's text or facts.
- **Exit code.** 0 only when there are at least 50 labels and at least 85% are within one letter.
  Otherwise 1, saying "too few labels" or "below target".
- **Letters.** A=4 … F=0 (there is no E), so "within one" means a difference of at most 1. D
  next to F counts as within one, as in the learning code.

## Acceptance criteria
- [ ] `letterAgreement` counts exact matches and within-one matches. It meets the target only at
  ≥ 50 labels and ≥ 85%, and a label with no grader letter counts against it (unit tests).
- [ ] Preferences pass `applyPreference` field by field, and an unknown field or bad value is
  refused by name (unit tests).
- [ ] Labels are checked line by line; a bad line stops the run naming its line number only (unit
  tests).
- [ ] The CLI runs end to end on a temp folder with a fake live client, prints ids and letters
  only, and its exit code follows the target (cli tests).
- [ ] No email text appears in anything printed (a test asserts it).
- [ ] CI's `eval --all` is unchanged: the agreement run is never part of it.

## Failure modes
- A missing labels or preferences file is one line naming the file, exit 1.
- A model call that fails (API down, no fixture) marks that label "couldn't grade", and the run
  goes on.

## Observability
None new: it is an offline measure Paul runs. The gateway's own `llm.call` spans apply in live
and record modes.

## Out of scope
- Grading with learned weights, and turning the route on in the app.
- Committing any real label or fixture. Everything real stays under `private/`.
