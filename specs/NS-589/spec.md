# NS-589: Count atom-text terms in resume tailoring and coverage scoring

Status: in progress (autonomous lane)
Parent: #1257 · Issue: #1504
Requirements: TLR-001 (selecting lines), TLR-004 (pre-send score)
Rules that apply:
- ADR-0004: a counted term must be named by a cited resume atom's own text; lines still cite
  resume atoms only. No new claim: skills and the validator are unchanged.

## Why
A bullet like "Built the Kafka consumer" names Kafka in its text, but when Kafka isn't in the
atom's `how` or the skills line, the tailor gives it no relevance (it may be dropped to fit one
page) and the pre-send score reads the requirement as missing. The line itself is true and the
validator already lets it stand.

## What the code does today
- `tailor.ts`: relevance and `notClaimed` use `atomTerms(atom, skills)`: `how` plus master
  skills the atom's text names.
- `score.ts` `keywordCoverage`: the vocabulary is master skills, atoms' `how` and (NS-567)
  evidence `how`.

## Behavior
- `atomTerms(atom, skills, jobWords)` also returns each job term (`jobTerms` of the job's
  requirements and nice-to-haves) that the atom's own `what` or line names
  (`atomNamesJobWord`: case-sensitive, and a line's first word only when written like a name).
  Relevance and `notClaimed` use it.
- `preSendScore` takes the resume. A job term counts toward coverage only when an atom the
  resume's lines cite names it in its own text and the rendered resume names it. Without the
  resume, no atom-text term counts.
- Unchanged: `tailorSkills` (no new skill), `validate.ts`, lines, the send path. No schema, no ADR.

## Acceptance criteria
- [x] An atom whose text names a job term (not in its `how` or the skills) ranks for that
  requirement and survives a one-page trim.
- [x] That requirement counts as covered in the pre-send score when the atom is on the page.
- [x] A requirement term no atom names still reads missing, and so does one only a dropped
  atom names.
- [x] No new skill is added from atom text.
- [ ] Reviewer and security-reviewer on the PR.

## Out of scope
New skills from atom text, model changes, fit scoring in `packages/sources`.
