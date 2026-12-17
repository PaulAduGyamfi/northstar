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
  so the list itself never republishes them. `scripts/check-denylist.py` hashes each word and each
  run of up to three words in a text file and fails on any match, naming the file and line, never
  the word. A missing or empty list fails too.
- The four mockup screenshots (`docs/design/mockups/*.png`) are captured again from the edited
  pages, since they showed the same names as pictures.
- Specific layoff months in `13-search-diagnostics.md` become relative ("month 1", "month 3").

## Acceptance criteria
- [ ] `scripts/check-personal-data.sh $(git ls-files)` passes on the branch.
- [ ] `bash scripts/test-check-personal-data.sh` passes: a test-only word and phrase fail the
  check (any case, across punctuation and line breaks), a longer word passes, an empty list fails.
- [ ] No plaintext denylisted word anywhere in the tree (the script over every tracked file).

## Failure modes
- The denylist file is missing: the script fails loudly rather than passing silently.

## Observability
None: a commit check.

## Out of scope
- Git history still holds the words; rewriting it is Paul's decision (D1).
- `.pre-commit-config.yaml` and `.github/` are unchanged.

## Decisions made without Paul
- Hashes, not plaintext: a plaintext denylist would republish the words. Unsalted SHA-256 of a
  short word can be guessed by hashing a list of candidates, so the hashes hide the words from a
  casual reader, not from a determined one; git history holds them anyway (D1).
- One side-project name is also an ordinary English word, used by the reply validator's
  commitment-word list and its tests, and named in harness files and `.pre-commit-config.yaml`
  (which agents may not edit). It is replaced in the product docs but not denylisted.
- The self-test is run by hand and by `/verify`; wiring it into CI needs a `.github/` change,
  which is Paul's.

## Open questions
- None.
