# Pilot inventory: clean clone to running the loop

Names only, no values. Sources: AGENTS.md's Commands table, `.env.example`, `packages/db/src/candidate.ts`, `kill-switch-write.ts`.

## 1. Machine
- Node 24 (`nvm use`), pnpm (`corepack enable pnpm`), Docker, pre-commit (optional for the pilot).
- Chromium is needed only if `WORKER_APPLY_BROWSER=on`.

## 2. Setup commands, in order
1. `pnpm install --frozen-lockfile`
2. `cp .env.example .env`. Split it: the part above "Apps" stays in `.env`, the Apps part goes to `.env.app`. Replace every `change-me`.
3. `docker compose -f docker-compose.yml up -d --wait`
4. `pnpm --filter @northstar/db db:migrate`. This runs as the owner from `.env`.
5. Once, in psql as the owner: `ALTER ROLE northstar_app LOGIN; \password northstar_app`. Then percent-encode the password into `DATABASE_URL`.
6. Sign-in key: generate it, then store its SHA-256 as `NORTHSTAR_SIGNIN_KEY_SHA256`. There is no helper command today; pilot:check should give one.
7. Optional: an extension token, whose SHA-256 is `NORTHSTAR_EXTENSION_TOKEN_SHA256`.
8. Optional: the vault master key file at `VAULT_MASTER_KEY_FILE`, and VAPID keys (`PUSH_VAPID_*`).
9. `pnpm --filter @northstar/api start`, `pnpm --filter @northstar/web build && … start`, `pnpm --filter @northstar/worker start`.

## 3. Env names
`.env` (owner, compose):
- POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_PORT, DATABASE_MIGRATION_URL
- TEMPORAL_PORT, TEMPORAL_UI_PORT
- S3_ACCESS_KEY, S3_SECRET_KEY, S3_PORT
- GRAFANA_PORT, OTLP_GRPC_PORT, OTLP_HTTP_PORT

`.env.app`, required for the pilot:
- DATABASE_URL, ANTHROPIC_API_KEY
- GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET (for `funnel inbox`, `interviews`, `prep`, `drafts`)
- NORTHSTAR_SIGNIN_KEY_SHA256, NORTHSTAR_API_PORT, NORTHSTAR_WEB_ORIGIN

`.env.app`, optional or with a default:
- NORTHSTAR_API_ORIGIN (web: exported in the shell, not read from `.env.app`)
- NORTHSTAR_EXTENSION_TOKEN_SHA256, VAULT_MASTER_KEY_FILE
- OPENAI_API_KEY (only with JOB_EMBEDDINGS=on)
- PUSH_VAPID_PUBLIC_KEY, PUSH_VAPID_PRIVATE_KEY, PUSH_VAPID_SUBJECT
- APPLY_DAILY_CAP, APPLY_MIN_GAP_SECONDS
- WORKER_PIPELINE_CONCURRENCY, WORKER_APPLY_BROWSER_CONCURRENCY
- TEMPORAL_ADDRESS, TEMPORAL_NAMESPACE
- WORKER_APPLY_BROWSER, WORKER_CHROMIUM_PATH, WORKER_JOB_PIPELINE, WORKER_QUEUE_DAILY_CAP
- ALERT_QUIET_HOURS, ALERT_TIME_ZONE, ALERT_TIER1_IN_QUIET_HOURS
- LLM_DAILY_CAP_USD, LLM_MONTHLY_CAP_USD (recommend setting these for the pilot)
- JOB_EMBEDDINGS, JOB_DUPLICATE_THRESHOLD
- RECRUITER_EXTRACT, RECRUITER_REPLIES, FOLLOW_UP_NUDGES
- PREP_TIME_ZONE, PREP_WORKING_HOURS

## 4. Profile prerequisites (stored data the loop reads)
The first command creates the candidate (`soleCandidate`); a second candidate is an error.

Required for packages to file (`preparePackage` refusals):
- `profile import-resume data/<file>` (the resume import; `no_resume_file` comes from tailoring)
- `profile contact set --first --last --email --phone` (`no_contact`, `no_phone`)
- `profile settings set …` for the factual answers forms ask (work_authorization --for <country>, etc.)
- `jobs prefs set titles|locations|remote|compFloor|queueAt …` (fit scoring and the queue band)
- Jobs to score: `jobs watch add <board> --tier N` (+ `jobs run` or `jobs poll`), or `jobs add <url>`
- Greenhouse jobs only, for now: the form read (`no_ats_source`, `no_form` for the others)

Recommended:
- `jobs domains add <company-id> <domain>` (mail linking, interview detection)
- `profile facts set`, `profile work set`, `profile interview` / stories, `profile thesis set`
- `jobs alerts set zone <IANA>`

## 5. Worker flags and switches
Env (all default off):
- WORKER_JOB_PIPELINE=on: queue, tailor, form read, package to the Queue, submission run started.
- WORKER_QUEUE_DAILY_CAP: 1–25, default 5.
- WORKER_APPLY_BROWSER=on with WORKER_CHROMIUM_PATH: actually submits after approval.
- PUSH_VAPID_*: the notifier.

Kill switches (stored; no row means ON; flipped on `/health`):
- `auto_apply`, `adapter:<ats>`, `source:<kind>`, `agent:<route>`, `vault`, `push`, `gmail_drafts`, `calendar_writes`, `gmail_labels`.
- Pilot concern: the switches default ON. The safety for model routes comes from env flags and per-route "off by default" config. Verify which `agent:*` routes the loop actually calls.

Model routes on the loop's path (each "off by default" in code; check how each is turned on): job-extract (`jobs add` fallback), job-match (assist, no caller turns it on), mail-classify (`funnel inbox`), recruiter-extract (RECRUITER_EXTRACT), resume-tailor (off; the deterministic tailor runs).

## 6. Daily routine (Paul runs these)
- `jobs run` (polls boards, scores, alerts) or the worker's starter.
- `funnel inbox` (Gmail consent each run).
- The web Queue: approve or reject packages and replies; `/health` for switches and Stuck work.
- `funnel drafts`, `funnel interviews`, `funnel prep` as needed.
- `jobs check` (liveness).

## 7. Gaps pilot:check should catch
- `.env.app` missing a required name, or still holding `change-me`.
- The owner's names present in `.env.app` (the apps refuse to start).
- Stack services not healthy; migrations pending; `northstar_app` can't log in.
- No candidate / resume import / contact / prefs / watches.
- Node version, pnpm, a built web app.
- The sign-in key hash shape (64 hex characters).
- pilot:check must never print a value.

## Orchestrator answers (2026-11-28, for the beta plan)
1. The check lists every kill switch's state (on/off) next to the env flags. These aren't secrets.
2. Board polling moves into the worker: behind a flag that defaults to off, with the same breakers and backoff as `jobs run`. A core beta item.
3. The check lives in apps/worker as `pnpm --filter @northstar/worker check`, with a root `beta:check` alias. No new folder.
4. A small helper generates the sign-in key and the extension token. It prints the key once and the SHA-256 line for the apps' settings file. The check names the helper as the fix.

## Open questions for the plan (answered above)
- No `jobs run`-style scheduler in the worker for board polling: is `jobs run` in a terminal part of the daily routine?
- How do the model-route defaults ("off by default") actually get turned on? There's an env flag per route in some packages and not others. Needs a read of each `load*Config`.
- `pnpm pilot:check` as a root script means a new package or a script file: where does it live? (`scripts/` is for shell; `packages/pilot`? or `apps/cli`?)
