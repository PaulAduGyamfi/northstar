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
- [ ] `scripts/check-denylist.py $(git ls-files)` passes on the branch (the shell check's only
  other finding is its own phone regex, which pre-commit already excludes).
- [ ] `bash scripts/test-check-personal-data.sh` passes: a test-only word and phrase fail the
  check (any case, across punctuation and line breaks, inside a camelCase identifier, behind a
  zero-width or fullwidth character, in a file that isn't UTF-8), a longer word passes, and an
  empty or missing list fails.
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
- The self-test runs by hand only; wiring it into CI needs a `.github/` or harness change, which
  is Paul's. AGENTS.md is not updated for the new files (NS-471 is shrinking it).
- ADR-0005 (Accepted) had the employer name in one Alternatives line; it now reads "enterprise
  background". The decision itself is unchanged.

## Open questions
- None.
