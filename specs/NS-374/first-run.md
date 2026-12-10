# #794: `pnpm start` sets itself up the first time

Parent: #794 (the robustness pass). Paul, relayed by the orchestrator on 2026-12-10: "There
shouldn't be anything for me to do besides login and test it out".

## What changes

`pnpm start`'s first step makes everything a first run needs that no person has to make
(`apps/worker/src/launch/first-run.ts`, real ports in `node-ports.ts`'s `settingsPorts`):

- `.env` and `.env.app` from `.env.example`'s two parts, when missing (`wx`, mode 600).
- In a line still holding `change-me`: the owner's database password (also in
  `DATABASE_MIGRATION_URL`), `S3_SECRET_KEY`, `DATABASE_URL`'s password, the sign-in key's SHA-256
  and `VAULT_MASTER_KEY_FILE` (`~/.northstar/vault.key`, kept if it exists).
- While no active line sets them: the `PUSH_VAPID_*` pair and `WORKER_CHROMIUM_PATH` (an installed
  full Chromium or Chrome; never the headless shell; nothing downloaded).
- The Claude key, asked with hidden input on every start while it is still the placeholder
  (agent 3's in-app checklist says "start it again; it will ask"); Enter skips it.
- After the database updates: `northstar_app` gets LOGIN and a SCRAM verifier of `DATABASE_URL`'s
  password, through `docker compose -f docker-compose.yml exec -T postgres psql` on stdin, only
  while it can't log in.

The sign-in key is printed once, after its file is written, and "Sign in with the sign-in key
shown above." follows the link. Nothing else secret is printed or logged.

## Rules that apply

ADR-0018 (sign-in key, only its SHA-256 stored), ADR-0010 (vault key file outside the repo),
ADR-0032 (VAPID pair made locally), NS-212 (the app's login owns nothing), NS-235 (owner
credentials only in `.env`), ADR-0042 (no headless shell for sending).

## Never

- Replace a value that isn't the placeholder, or make a file that exists.
- Print or log a secret other than the sign-in key, once.
- Put a password in a command's arguments or send it to the database in plain text.

## Left for Paul

The extension key (`pnpm keys`), the Google OAuth clients for Gmail and Calendar, the OpenAI key,
and Chromium when none is installed.
