# NS-472: Scrub personal identifiers from public docs and guard against their return

Status: draft
Requirements: the repo-wide rule in AGENTS.md ("This repo is public. Nothing personal goes in it")
Rules that apply: ADR-0011 (commit checks), `.claude/rules/tests.md` (synthetic fixtures only)

## Why
Parent #1191 (SaaS Phase 1). Some public docs name things from Paul's real life (past employers,
side projects and similar) as examples. The repo is public, so these must become synthetic
stand-ins, and the commit checks must fail if they come back.

## Behavior
- The listed requirement docs, `docs/open-questions.md`, `docs/differentiators.md` and the four
  design mockups use invented companies and projects (example.com) instead of the real names.
  Each requirement keeps its meaning.
- The rest of the tree (code, fixtures, evals, prompts) holds none of those words either.
- `scripts/check-personal-data.sh` also checks every text file against a denylist. The denylist
  is stored as SHA-256 hashes of the lowercased words and phrases (`scripts/personal-denylist.sha256`),
  so the list itself never republishes them. The script hashes each word and each run of up to
  four words in a file and fails on any match, naming the file and line, never the word.

## Acceptance criteria
- [ ] `scripts/check-personal-data.sh $(git ls-files)` passes on the branch.
- [ ] A test file holding a denylisted word fails the script (`scripts/test-check-personal-data.sh`).
- [ ] No plaintext denylisted word anywhere in the tree (the script over every tracked file).

## Failure modes
- The denylist file is missing: the script fails loudly rather than passing silently.

## Observability
None: a commit check.

## Out of scope
- Git history still holds the words; rewriting it is Paul's decision (D1).
- `.pre-commit-config.yaml` and `.github/` are unchanged.

## Open questions
- None.
