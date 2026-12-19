# NS-566: Synonym and alias equivalence in keyword coverage

Status: in progress (autonomous lane)
Parent: #1415 (NS-554) → #1327 → #1257 · Issue: #1436
Requirements: PRF-005 (profile keyword alignment), TLR-004 (pre-send keyword coverage)
Rules that apply: ADR-0004 (no fabrication: scoring only, no new claim), AGENTS.md "Code decides"
(a fixed list in code, no model), `.claude/rules/tests.md`.

## Why
Keyword checks read a real skill as missing when the resume and the job spell it differently:
"Postgres" on the resume against "PostgreSQL" in the posting, "k8s" against "Kubernetes". The
profile grade then loses alignment points, and the pre-send score undercounts coverage, for a
skill Paul truly has.

## Behavior
A fixed, reviewed alias table (`STACK_ALIASES`, `packages/profile/src/stack-aliases.ts`) maps a
`STACK_TERMS` name to its other spellings, for example PostgreSQL → Postgres, Kubernetes → K8s,
Go → Golang and JavaScript → JS. Each spelling says whether it needs its exact case. "JS" does,
so that ".js" in "Node.js" is not read as JavaScript.

- **Profile keywords (PRF-005):**
  - `targetKeywords` counts a job toward a name when the job uses any of its spellings.
  - A `STACK_TERMS` entry that is another name's alias ("Postgres") is never a keyword of its own,
    so one skill is never asked for twice.
  - `keywordFindings` treats a keyword as named when the profile's text uses any spelling, or one
    of its tags is exactly an alias.
- **Pre-send coverage (TLR-004):** `keywordCoverage` counts a requirement as covered when a known
  term, or one of its spellings, appears in both the requirement and the rendered resume.

Nothing written on a resume or profile changes. This changes how existing words are scored, and
adds no claim.

## Acceptance criteria
- [ ] A profile saying "Postgres" covers a target job asking for "PostgreSQL", and the reverse.
- [ ] A resume skill "Postgres" covers a requirement naming "PostgreSQL" in the pre-send score.
- [ ] An unrelated term still reads as missing.
- [ ] No false merges: Java isn't JavaScript, "Node.js" isn't JavaScript, and AngularJS isn't
  Angular.
- [ ] Every table key is a `STACK_TERMS` name, and no spelling appears in two groups.
- [ ] Reviewer and security-reviewer on the PR.

## Failure modes
Plain code over in-memory text: there is no dependency to fail. A wrong alias would count a skill
Paul lacks as covered. The table is short and fixed, and each entry has a test.

## Observability
No change. The findings and scores already recorded carry the result.

## Out of scope
- Aliases for words outside `STACK_TERMS`.
- Fit scoring in `packages/sources` (another package).
- Any change to resume text or the validator.

## Open questions
- None. Ambiguous short forms ("TS", used in clearance names like "TS/SCI") are left out on
  purpose.
