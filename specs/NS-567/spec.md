# NS-567: Overlooked, evidenced strengths in resume tailoring

Status: in progress (autonomous lane; Paul chose option 1 on 2026-12-20)
Parent: #1415 (NS-554) → #1327 → #1257 · Issue: #1437
Requirements: DNA-005 (overlooked strengths), TLR-001…004 (tailoring)
Rules that apply:
- ADR-0004 and its amendment, ADR-0096 (Proposed): what a tailored resume's skills may cite.
- `.claude/rules/db.md`: a resume reader filters `kind = 'resume'`; this adds a separate,
  named reader for skill evidence.

## Why
The resume can leave out a skill Paul has shown on his LinkedIn or personal site. When a job asks
for that skill, the tailored resume should list it, backed by the line that shows it, without
adding a claim nothing backs.

## What the code does today
- `overlookedStrengths` returns Career DNA dimensions with counts, not skills.
- `readResumeMaster` reads the current resume import only, and `validateTailoredResume` lets a
  skill the resume doesn't list stand only if it cites a resume atom that names it.

## Behavior (Paul chose option 1)
- **Reading:** `readTailorInput` (packages/db) also reads `skillEvidence`: the atoms of Paul's
  current LinkedIn and personal-site imports (id, `what`, `how`, line), through its own reader,
  `readSkillEvidence`. `readResumeMaster` is unchanged and stays resume-only, so the audit,
  scoring and the thesis never see these atoms.
- **Tailoring:** `tailorSkills` may add a skill that one of these atoms names in its `how`, only
  when a job requirement names it (job relevance) and no resume atom already proves it. It cites
  the evidence atoms, and is marked `added`, like any added skill.
- **Checking:** `validateTailoredResume` accepts a skill that cites an evidence atom naming it.
  Every **line** (summary and experience) still cites resume atoms only: a line citing an evidence
  atom fails as an unknown atom.
- Nothing is written to the resume's lines, no locked fact changes, and no schema changes.

## Acceptance criteria
- [ ] A job asking for a skill that only a LinkedIn or site atom proves gets that skill, citing
  that atom, and the result validates.
- [ ] A skill no evidence names, or one the job doesn't ask for, is not added.
- [ ] A line citing an evidence atom fails the check.
- [ ] A skill citing an evidence atom that doesn't name it fails.
- [ ] `readSkillEvidence` reads only the candidate's current LinkedIn and site imports, never the
  resume's or another candidate's.
- [ ] ADR-0096 records the decision (Proposed, for Paul to accept).
- [ ] Reviewer and security-reviewer on the PR.

## Out of scope
- Using these atoms in any resume line, summary, cover letter or answer.
- Career DNA's own overlooked-strengths page.
