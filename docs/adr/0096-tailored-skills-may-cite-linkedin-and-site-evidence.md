# ADR-0096 — A tailored resume's skills may cite LinkedIn and site evidence

**Status:** Accepted (Paul, in the NS-567 session, 2026-12-20) · **Date:** 2026-12-20

Amends ADR-0004 (provenance-anchored generation). Paul chose this option on 2026-12-20, in
session, on NS-567 (#1437); its status waits for his acceptance.

## Context
A tailored resume cites the current resume import only: `readResumeMaster` reads `kind =
'resume'`, and `validateTailoredResume` lets an added skill stand only if a resume atom names it.
Paul's LinkedIn export and personal site can show a real skill the resume leaves out (DNA-005).
When a job asks for that skill, the tailored resume can't list it today, though the evidence is
his own and is stored as experience atoms with verbatim source lines (NS-133, NS-209).

## Decision
- **Skills only.** The skills list of a tailored resume may cite atoms of Paul's current LinkedIn
  and personal-site imports. Summary and experience lines still cite resume atoms only.
- **Reading.** `readTailorInput` gives the tailor these atoms as `skillEvidence`, through a
  separate reader, `readSkillEvidence` (packages/db). `readResumeMaster` stays resume-only, so
  audits, scoring, stories and the thesis never see them.
- **Adding.** `tailorSkills` adds such a skill only when a job requirement names it and no resume
  atom already proves it. It cites the evidence atoms and is marked `added`, so Paul can turn it
  off (`applySkillToggles`).
- **Checking.** `validateTailoredResume` accepts a skill citing an evidence atom only when that
  atom names the skill (`atomNames`). A line citing one fails as citing an unknown atom.
- No schema change. Locked facts are untouched.

## Alternatives considered
- **Resume evidence only.** Reorder skills toward overlooked strengths using resume atoms. It
  stays inside ADR-0004 as written, but it surfaces nothing truly overlooked.
- **Let lines cite LinkedIn and site atoms too.** Rejected: a line is a claim about a role, and
  LinkedIn and site atoms aren't tied to the official employment record the way resume roles are.

## Consequences
- A tailored resume can list a real skill shown only on LinkedIn or Paul's site, when the job asks
  for it.
- A resume's skills may now rest on text outside the resume. The stored resume keeps the cited ids,
  so the claim stays traceable.
- Any later reader that shows a skill's sources must look up these ids among the LinkedIn and
  site atoms, not only the resume's.
