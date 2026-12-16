# NS-430: docs match the on-by-default setup, the check runs on a laptop, and setup reports the truth

Status: draft
Requirements: RES-007, RES-013, DX (setup), #794 (robustness pass)
Rules that apply: AGENTS.md "Keep this file current", .claude/rules/worker.md (the setup check and
the launcher), .claude/rules/web.md (plain words), ADR-0016

## Why
Agent 5's read-only audit of 2026-12-10 found that the docs still say the background work starts
off (it has started on since NS-398), that the documented check command can't finish on a
4-CPU, 15 GB laptop, and that the setup check and a few pages say things that aren't true. Paul:
"As they come let's fix based on your recommendation on what was found."

## Behavior (by slice)

### Slice 1: the docs, the settings example and the check
- README, the beta runbook and the settings example say plainly that checking for jobs, preparing,
  sending what Paul or a built-in rule approved, grading recruiter mail, replies and follow-ups are on from the
  first start, and how to start slowly: the "Observe and draft" preset, or pausing sending on
  Status. The banner no longer calls the page "Health" or says pausing `auto_apply` lets an
  application be sent.
- The settings example's `DATABASE_URL` comment says `pnpm start` gives the app's login, and
  `DISCOVERY_SEED`'s says unset means on. `INTERVIEW_BRIEF_SUMMARY` is listed.
- AGENTS.md no longer says there is no application code.
- `loadEmbedConfig` stays as it is: it has no caller outside its tests, AGENTS.md already says its
  own default is off, and aligning it would change a test's assertion.
- The root `check` script runs at most two tasks at once, and the packages whose tests start
  PGlite or a browser (db, pipeline, api, worker, gateways) cap Vitest's workers, so the whole
  check finishes on a 4-CPU, 15 GB machine.

### Slice 2: the setup check and the web
- The setup check lists "Pick a company to watch" only when finding companies is off and there
  are no watches (the web app's `companySource` rule).
- A rotated database password recovers: the check's fix line points to a step that exists.
- A failed or refused re-tailor of a job's resume says so, and the reply is parsed.

### Slice 3: API and settings hygiene
- GET /handoffs, /feed and /approvals/package answer 503 on a database failure.
- Environment reads in the `bin.ts` files go through config loaders.
- Stored weekly plans are parsed with Zod.

## Acceptance criteria
- [ ] Slice 1: no doc or settings comment says these steps start off; `pnpm check` uses a concurrency cap and the five packages cap
      their workers.
- [ ] Slice 2 and 3 as above, each with tests.

## Failure modes
Docs and settings only in slice 1, and test settings. A lower worker cap makes the suites slower,
never different.

## Observability
None changed.

## Out of scope
`.github/` and `.claude/`: if /verify needs a cap too, that is a note for Paul.

## Open questions
None.

## Issue #1019 follow-up

Complete the setup audit by validating weekly growth plans, returning 503 for unavailable database reads and routing runtime settings through configuration loaders.

### Plan and verification

Retain earlier setup and concurrency fixes. Share path defaults between command entry points. Keep the API settings parse in the API and avoid logging sensitive values.

API failure and configuration tests, domain and profile plan cases, workspace type checks. Existing setup work covers the laptop concurrency cap, company-source check and setup guidance.
