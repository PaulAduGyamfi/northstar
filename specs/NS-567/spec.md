# NS-567: Feed overlooked, evidenced strengths into resume tailoring

Status: draft, blocked on a decision (autonomous lane)
Parent: #1415 (NS-554) → #1327 → #1257 · Issue: #1437
Requirements: DNA-005 (overlooked strengths), TLR-001…004 (tailoring)
Rules that apply: ADR-0004 (no fabrication: every claim cites an atom or story),
`.claude/rules/db.md` (a reader that means the resume filters `kind = 'resume'`).

## Why
The resume can leave out a skill Paul has shown on his LinkedIn or personal site. When a job
asks for that skill, the tailored resume should be able to show it, without adding a claim that
nothing backs.

## What the code does today (read before planning)
- `overlookedStrengths` (`packages/profile/src/career-dna/overlooked.ts`) returns Career DNA
  **dimensions** (for example `infrastructure`) with counts of LinkedIn and site lines that back
  them and aren't on the resume. It returns no skill names and no atom ids.
- Tailoring's master (`readResumeMaster`, `packages/db/src/tailor-write.ts`) reads the current
  **resume** import only. That is on purpose: db.md says a resume reader must filter
  `kind = 'resume'`, or LinkedIn and site rows leak into scoring.
- `validateTailoredResume` lets a skill the resume doesn't list stand only if it cites master
  atoms that name it. A LinkedIn or site atom isn't a master atom, so a skill backed only there
  can't pass today.

So "feed overlooked strengths into tailoring" can't be done inside `packages/profile` while
keeping the validator's rule as it is. Doing it needs a decision.

## Options
1. **Cite LinkedIn and site atoms for skills only.** The tailor input also reads the current
   LinkedIn and site atoms (id, `how`, line), as evidence a skill may cite and never as a resume
   line. `tailorSkills` adds a job-relevant skill those atoms prove, and the validator accepts a
   skill citing such an atom when the atom names it.
   - Touches packages/db's tailor reader, `packages/profile` (types, tailor, validate), and the
     input's hash.
   - Changes what a tailored resume may cite, which probably needs an ADR-0004 amendment.
2. **Resume evidence only.** Reorder skills toward overlooked dimensions using resume atoms
   alone. This stays inside packages/profile, but it surfaces nothing that is truly overlooked,
   so it misses the issue's point.
3. **Hand it to Paul** (`needs:paul`): option 1 widens provenance.

## Acceptance criteria
To be written once an option is chosen.
