# Running Northstar (beta)

This page is the whole routine: setting Northstar up once, starting it each day, turning its
parts on, and dealing with anything that gets stuck. Every command runs in a terminal, from the
`northstar` folder.

## The first time

You need, once per computer:

- **Windows with WSL** (Ubuntu). Open the Ubuntu terminal for every command below.
- **Docker Desktop**, installed and open, with "Use the WSL 2 based engine" ticked.
- **Node.js 24**, through nvm.

Then:

1. Get the code and its tools:

   ```bash
   cd ~/projects/northstar
   nvm use && corepack enable pnpm
   pnpm install --frozen-lockfile
   ```

2. Make the two settings files. Copy `.env.example` to `.env`. Then move everything from the
   line `===== Apps: copy everything below into .env.app =====` downwards into a new file called
   `.env.app`. Replace every `change-me` with your own value; the comments next to each setting
   say what it is. Never share or commit these two files.

3. Make your sign-in key:

   ```bash
   pnpm keys
   ```

   Keep the key it prints somewhere safe (a password manager), then follow its two steps.

4. Start Northstar for the first time:

   ```bash
   pnpm start
   ```

   If it stops with a problem, it says in one sentence what to do. Do that, then run
   `pnpm start` again.

   The very first time, it stops after the database is ready because the app's own database login
   has no password yet. To give it one:

   ```bash
   docker compose -f docker-compose.yml exec postgres psql -U northstar northstar
   ```

   (if you changed `POSTGRES_USER` or `POSTGRES_DB` in `.env`, use yours in place of the two
   `northstar` words), then type
   `ALTER ROLE northstar_app LOGIN;`, press Enter, type `\password northstar_app`, and
   enter the same password you put in `DATABASE_URL` in `.env.app` (the password itself, not the
   `%` form some characters need in that line). Type `\q` to leave. Then run
   `pnpm start` again.

5. Open the link it prints (`http://northstar.localhost:3100`) and sign in with your key. On Today,
   choose "Add a passkey" so you can sign in without the key next time.

6. **Switch off sending before anything else.** On the Health page (`/health`), under Kill
   switches, turn **auto_apply** off. Every switch starts on, and auto_apply is the one that lets an
   approved application actually be sent. Keep it off until you've watched a few packages go
   through your Queue.

7. Tell Northstar about you. In a second terminal (leave `pnpm start` running):

   ```bash
   pnpm --filter @northstar/profile profile import-resume data/<your resume file>
   pnpm --filter @northstar/profile profile contact set --first <name> --last <name> --email <address> --phone <number>
   pnpm --filter @northstar/sources jobs prefs set titles "<job title>,<job title>"
   pnpm --filter @northstar/sources jobs watch add <a company's job board link> --tier 2
   ```

   Put your resume in the `data/` folder first. That folder is never saved to GitHub; Northstar
   sends your resume's text to Claude to read it, and nowhere else. `pnpm beta:check`
   lists what is still to set up, with the command for each.

## Every day

```bash
pnpm start
```

Then open `http://northstar.localhost:3100`. That's it.

- To stop Northstar, press **Ctrl-C** in that terminal, once. Your data is kept. Always stop it
  this way rather than closing the window, so nothing is left running.
- To also stop the database and services (for example before shutting the computer down), run
  `pnpm stop`. Your data is kept.
- If something goes wrong, Northstar prints one plain sentence saying what to do. pnpm sometimes
  adds a line of its own underneath, such as `ELIFECYCLE Command failed with exit code 1`. You can
  ignore that line: the sentence above it is the one that matters.
- If you ask for help in a public place (a GitHub issue, a forum), don't paste the lines labelled
  `[server]`, `[app]` or `[worker]`, your sign-in key or anything from `.env` or `.env.app`:
  describe what you saw instead.

## Turning things on

Everything starts off. Turn things on one at a time, and give each a day or two before the next.
Each one is a line in `.env.app` (remove the `#` at the start and set it to `on`). After changing
`.env.app`, stop Northstar with Ctrl-C and run `pnpm start` again.

1. `WORKER_BOARD_POLL=on`: Northstar checks the job boards you watch for new jobs on its own,
   scores them and tells you about fresh ones. You no longer need `jobs run` open.
2. `WORKER_JOB_PIPELINE=on`: for good matches, Northstar tailors your resume, fills in the
   application and puts it in your **Queue**. Nothing is sent: each one waits for you.
3. `WORKER_ANSWER_DRAFTS=on`: when an application asks a question you haven't answered before,
   Northstar drafts an answer from your own stories and puts it in your Queue for you to approve.
4. `WORKER_APPLY_BROWSER=on` (with `WORKER_CHROMIUM_PATH` set to your Chromium): approved
   applications (by you, or by a rule you set to approve some for you) can now be sent, but only
   while **auto_apply** on the Health page is on. Turn auto_apply on last, when you're ready.

To stop anything at once, turn its switch off on the Health page. It stops at its next step, with
no restart. auto_apply off stops every application from being sent.

## When something gets stuck

The Health page shows a **Stuck work** list: things Northstar tried several times and gave up on.
Each says what it was and why it stopped. For each one, choose:

- **Retry**: try it again (after you've fixed what it says, such as a missing setting).
- **Skip**: leave it; it won't be tried again.
- **Hand off**: you'll do it yourself by hand.

Applications that need you (a CAPTCHA, a sign-in, a question only you can answer) show on Today
under **Needs your hands**, with what to do.
