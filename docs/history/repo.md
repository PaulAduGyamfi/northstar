# History: Repository, toolchain and local stack

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

## Where the project is

Northstar runs locally on Paul's machine. The beta runbook (`docs/runbooks/beta.md`) covers
setup and daily use with `pnpm start`. The layout below includes the history of each feature.
Read these references before you build anything.

1. `docs/00-vision.md`: what success means.
2. The requirement doc for your area (`docs/requirements/NN-*.md`). Cite requirement IDs
   (`APPLY-004`, `SRC-013`) in specs, commits and pull requests.
3. `docs/architecture/system-design.md` and every ADR the requirement points to (`docs/adr/`).
4. For UI work, read `DESIGN.md`, `docs/design/tokens.md`, `docs/adr/0058-daylight.md` and
   `docs/requirements/12-ui-ux.md`.


## Layout


Exists now:

- `docs/`: vision, `requirements/`, `architecture/`, `adr/` (`NNNN-title.md`), `design/`
  (research brief, tokens, mockups), `cost-model.md`, `roadmap.md`, `open-questions.md`, and since
  NS-295 `runbooks/beta.md` (Paul's routine: first-time setup, every day `pnpm start`, turning
  the worker's settings, which start on since NS-398 (turn them off to start slowly), and "When something gets stuck";
  since NS-307 also "Steps you run yourself": checking the inbox and the calendar, adding growth
  skills and planning the week, and turning on notifications). A web page that points to it names
  one of its headings through `inGuide` (`apps/web/src/setup-guide.ts`), checked by a test.
  Since NS-317 also `job-data-apis.md`: paid and free job-data APIs compared for finding jobs at
  companies Paul hasn't named, and Jobright (no API or partner program found; never scraped).
  NS-317 was research only. Paul picks the provider. Check its full terms before integration.

- `specs/TEMPLATE/`: spec, plan and tasks templates. `specs/<ticket>/spec.md` per ticket.

- `.claude/`: the agent harness (settings, hooks, subagents, skills, path rules).

- `.github/`: `workflows/checks.yml` (commit checks, hook tests, lint/typecheck/test/build and
  compose validation on every PR), `dependabot.yml` (actions, npm, compose images),
  `branch-protection.json`, the PR template. Paul reviews PRs himself; there is no AI review in CI.

- `.pre-commit-config.yaml` + `scripts/check-personal-data.sh`: commit checks (ADR-0011).

- `LICENSE`: Apache-2.0.

- Root toolchain (ADR-0011): `package.json` (pins pnpm via `packageManager`), `pnpm-workspace.yaml`
  (14-day `minimumReleaseAge`), `.nvmrc` (Node 24), `.npmrc` (`engine-strict`), `turbo.json`,
  `biome.json` (code files only; `.claude/` excluded), `tsconfig.base.json` (strict).

- `docker-compose.yml` + `.env.example` (NS-104): the local stack. Named volumes only, ports on
  127.0.0.1, images pinned by digest. No host bind mounts, `privileged` or `build:` in it, ever.
  Editing any compose file with the editor asks Paul. The sandboxed shell can't write
  `docker-compose.yml` or `.env`. Agents run compose only as
  `docker compose -f docker-compose.yml up -d|ps|exec …` from the repo root (NS-109). The
  pinned `-f` keeps compose from loading a `compose.yaml` or `*.override.yml` someone left
  next to it, and the guard refuses a `.env` that sets any `COMPOSE_` variable.

- `data/`, `private/`: **gitignored.** Paul's real resume, stories, writing samples, inbox exports
  and real-mail eval labels live here and never get committed.
