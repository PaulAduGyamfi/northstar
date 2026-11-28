# NS-295: Beta readiness: one command to start, a setup check, key helpers and a runbook

Status: in progress (slices 1 and 2 merged; slice 3)
Requirements: RES-013 (health in plain words), OBS-002, NFR-SEC (secrets never printed), UX-045 (plain,
no-guilt copy), issue #497 and its added-scope comment (parent #493)
Rules that apply: AGENTS.md (Secrets, Commands, Never), ADR-0018 (sign-in key), ADR-0019 (extension
token), NS-212/NS-235 (owner credentials only in `.env`, apps load `.env.app`),
`.claude/rules/db.md`, `.claude/rules/worker.md`

## Why
Running Northstar today means a long list of commands, settings and one-off steps spread across
README and AGENTS.md. Paul's rule for the beta: "it needs to be easy to use. it should be made for a
nontechnical person, so no jargon that they question the meaning of and no clutter." That covers
the terminal too: plain sentences, and each problem says what to do.

## Behavior (all slices)
- `pnpm keys` makes a new sign-in key and extension token. It prints each one once, for Paul to
  keep, and the line to put in `.env.app` (`NORTHSTAR_SIGNIN_KEY_SHA256=…`,
  `NORTHSTAR_EXTENSION_TOKEN_SHA256=…`), in two numbered steps. It stores nothing.
- `pnpm beta:check` (`pnpm --filter @northstar/worker check`) is read-only. It prints one plain
  line per item, a mark and a sentence, and for each problem the one command that fixes it. It
  never prints a setting's value, a key, an address or any of Paul's data. Items:
  - Settings: `.env.app` has the names the apps need, none still `change-me`, and the sign-in key
    line has the right shape; the owner's credentials are not in the apps' settings; `.env` has
    the owner's names (names only: the check keeps the text before each `=` and nothing else).
  - The database answers (as the app), and its updates are applied up to the newest file.
  - Temporal answers.
  - Paul's profile: a resume imported, contact details, factual answers, search preferences, at
    least one watched board (what `preparePackage` and scoring need).
  - The worker's settings (board checks, the job pipeline, sending in the browser, answer drafts)
    and every safety switch, on or off, `auto_apply` first.
  Items are "needed to start" (settings, database, Temporal) or "to do" (profile); only a "needed to
  start" problem fails the command.
- `pnpm start` (slice 2, `apps/worker/src/launch/`, run by `bin.ts launch`): runs the settings checks, starts the local stack through the exact allowed
  form (`docker compose -f docker-compose.yml up -d --wait`), applies new database updates
  (`db:migrate`, which loads only `.env`), runs the rest of the checks, then runs the API, the web
  app and the worker in one terminal with short labelled lines, and prints the web address. A
  problem in one of its own steps stops it with one plain sentence and the fix, never a stack
  trace (an app's own lines, a crash's included, are shown labelled, as when run by hand). Ctrl-C stops all
  three. `pnpm stop` stops the stack and keeps the data (`docker compose -f docker-compose.yml
  stop`); it never removes volumes.
- `docs/runbooks/beta.md` (slice 3): first-time setup, every day (`pnpm start`, open the link),
  turning things on and off (`auto_apply` first), and what to do with Stuck work. README's Getting
  started points at it, and `.env.example`'s Apps part gets a commented beta block, every default
  off.

## Slices
1. **Keys and the check.** `pnpm keys` (apps/api, `src/keys.ts`, `keys` script, root alias);
   `pnpm beta:check` (apps/worker `src/check/`, run by `bin.ts check`; root alias). Migration 0118:
   `northstar_applied_migrations()`, a SECURITY DEFINER function that returns only how many
   migrations are applied, which the app role may run (it can't read Drizzle's table). Missing
   function = older than 0118 = updates pending.
2. **Start and stop.** A launcher in plain Node (no dependency) in `apps/worker/src/launch/`
   (plain steps over ports in `run.ts`, child processes in `node-ports.ts`, labels and filtering in
   `output.ts`), run by `bin.ts launch|stop`; root `start`/`stop` scripts. The check gains a
   settings-only stage (`check --settings`) and a ready stage (`check --ready`), both problems only.
3. **Runbook, README, preset.**

## Acceptance criteria (slice 1)
- [ ] `pnpm keys` prints a fresh key and token and their SHA-256 lines; the SHA-256 is what the API's
      `keyMatches` accepts (test against `keyMatches`).
- [ ] Every check item's words and fix on fakes; a problem's line never contains the setting's
      value (tests with secret-looking fake values).
- [ ] `.env` is read for names only: a value never leaves the reader (test).
- [ ] The migration count matches the journal after all migrations (PGlite), and a database without
      the function reads as "updates pending".
- [ ] Only "needed to start" problems make the command fail.
- [ ] README, AGENTS.md commands table, `.claude/rules/worker.md` and `db.md` updated.

## Acceptance criteria (slice 2)
- [x] `pnpm start` runs, in order: the settings stage, `docker compose -f docker-compose.yml up -d
      --wait`, `db:migrate`, the ready stage, a build, then the API, web app and worker (test).
- [x] It prints the link once the app answers, or a plain "taking longer" line with the link (tests).
- [x] Each step's failure stops it with its own plain sentence and the command with the details;
      Docker not installed has its own sentence (tests).
- [x] Ctrl-C stops all three, ends any still running after 10 s, says the data is kept and exits 0;
      an exit seen just before Ctrl-C counts as a stop (tests).
- [x] An app that stops by itself stops the rest and says which, exit 1 (test).
- [x] Apps' info lines and Next.js's own address are left out; an error shows only the setting it
      names, never its raw reason (tests).
- [x] `pnpm stop` runs `docker compose -f docker-compose.yml stop`, never `down` (tests).
- [x] The settings stage reads no database or Temporal and prints nothing when all is well (tests).
- [x] AGENTS.md, README and `.claude/rules/worker.md` updated.

## Acceptance criteria (slice 3)
- [x] `docs/runbooks/beta.md` in plain words: the first time (tools, the two settings files,
      `pnpm keys`, `pnpm start`, the database login's password, signing in, auto_apply off before
      anything else, the profile commands), every day (`pnpm start`, open the link, Ctrl-C,
      `pnpm stop`, pnpm's own error line can be ignored, never paste app lines in public),
      turning the four worker settings on one at a time, and Stuck work.
- [x] README's Getting started points at the runbook first, then the developer commands.
- [x] `.env.example`'s Apps part opens with a commented beta block: the four settings in order,
      auto_apply off first; every default stays off and no setting is defined twice.
- [x] AGENTS.md lists `docs/runbooks/` as existing.
- [x] `pnpm keys` ends by telling you to restart with `pnpm start` (test).
- The check's guide line still names README's Getting started (which now links the runbook):
  pointing it at the runbook directly would change slice 1's guard test, which is Paul's call.

## Failure modes
- Database or Temporal down: the item says so and names the fix (`pnpm start` starts them).
- A settings file missing: one line naming the file and the fix (`cp .env.example …`, the runbook).
- The check's own error: one plain line with the error's class, never its message.
- `pnpm start`: Docker not installed or not running, the database updates or the build failing,
  an app stopping: one plain sentence each, with the command that shows the details. pnpm itself
  adds a two-line header and, on a failure, an `ELIFECYCLE` line, which a script can't hide
  (`pnpm -s start` does).

## Observability
None new: the check only reads. The keys helper writes nothing.

## Out of scope
- Writing `.env` or `.env.app` for Paul (agents and code never edit them).
- A setup wizard in the web app.
- Turning anything on by default.

## Open questions
- Decided in slice 2: `pnpm start` runs `db:migrate` every time (idempotent, and simpler than
  reading the count first).
