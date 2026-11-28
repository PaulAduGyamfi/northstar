# Running Northstar (beta)

This page is the whole routine: setting Northstar up once, starting it each day, turning its
parts on, and dealing with anything that gets stuck. Every command runs in the Ubuntu terminal,
from the `northstar` folder unless it says otherwise.

## The first time

You need, once per computer:

- **Windows with WSL** (Ubuntu). Open the Ubuntu terminal for every command below.
- **Docker Desktop**, installed and open. In its Settings, tick "Use the WSL 2 based engine", and
  under Resources → WSL integration, turn it on for Ubuntu. Without that, Northstar can't find
  Docker even though it's installed.
- **nvm**, the tool that installs Node.js (nvm's own page shows the one command that installs it).
- **A Claude API key**, from the Anthropic Console (console.anthropic.com). Northstar uses it to
  read your resume and, if you turn it on, to draft answers. It costs a little each time. To set
  the most it may spend in a day, remove the `#` in front of `LLM_DAILY_CAP_USD` in `.env.app`
  and set a dollar amount.

Then:

1. Get the code and its tools:

   ```bash
   mkdir -p ~/projects && cd ~/projects
   git clone https://github.com/PaulAduGyamfi/northstar.git
   cd northstar
   nvm install && corepack enable pnpm
   pnpm install --frozen-lockfile
   ```

2. Make the two settings files. Copy `.env.example` to `.env`. Then move everything from the
   line `===== Apps: copy everything below into .env.app =====` downwards into a new file called
   `.env.app`. Never share or commit these two files.

   Fill in only these for now; every other `change-me` can stay as it is until you need it:

   - In `.env`: make up a database password and put it in both `POSTGRES_PASSWORD` and
     `DATABASE_MIGRATION_URL` (in place of `change-me`). Choose it now: the database keeps the
     first one it's given. Make up another for `S3_SECRET_KEY`.
   - In `.env.app`: make up a second password for Northstar's own database login and put it in
     `DATABASE_URL`, and put your Claude API key in `ANTHROPIC_API_KEY`.

   In the two lines that start with `postgres://`, a password with any of `# / ? @ %` in it
   needs those written as `%23 %2F %3F %40 %25`. Simplest: use only letters and numbers.

3. Make your sign-in key:

   ```bash
   pnpm keys
   ```

   Do its two steps: keep the sign-in key it prints somewhere safe (a password manager), and put
   the two lines it shows in `.env.app`.

4. Start Northstar for the first time:

   ```bash
   pnpm start
   ```

   If it stops with a problem, it says in one sentence what to do. Do that, then run
   `pnpm start` again.

   The very first time, it stops after "Updating the database…" saying the database didn't
   accept Northstar's password. That's expected: Northstar's own database login has no password
   yet. To give it one:

   ```bash
   docker compose -f docker-compose.yml exec postgres psql -U northstar northstar
   ```

   then type `ALTER ROLE northstar_app LOGIN;`, press Enter, type `\password northstar_app`, and
   enter the password you put in `DATABASE_URL` (the password itself, not the `%` form). Type
   `\q` to leave. Then run `pnpm start` again.

5. Open the link it prints (`http://northstar.localhost:3100`) and sign in with your key. On Today,
   choose "Add a passkey" so you can sign in without the key next time.

6. **Switch off sending before anything else.** On the Health page (`/health`), under Kill
   switches, turn **auto_apply** off. Every switch starts on, and auto_apply is the one that lets an
   approved application actually be sent. Keep it off until you've watched a few applications go
   through your Queue.

7. Tell Northstar about you. Add your resume in the app first: open Settings, then Your resume
   (`http://northstar.localhost:3100/settings/resume`), pick the file (PDF, Word or text, up to
   5 MB) and press Add. Northstar sends your resume's text to Claude to read it, and nowhere else.

   Then, still under **More** → **Settings**, add your name, email and phone under **Your contact
   details**, the jobs you want under **What jobs you want**, and the companies whose jobs you want
   to hear about under **Companies to watch**. For a company, paste the link to its job list on
   Greenhouse, Lever, Ashby, SmartRecruiters, Workable or Workday (for example
   `https://boards.greenhouse.io/<company>`).

   Two questions every application form asks (whether you can work in the country, and whether
   you need a visa sponsor) still need a command for now. Open a second Ubuntu terminal,
   `cd ~/projects/northstar`, and leave `pnpm start` running in the first one. There,
   `pnpm beta:check` lists what is still to set up, with the command for each.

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
   scores them and tells you about fresh ones.
2. `WORKER_JOB_PIPELINE=on`: for good matches, Northstar tailors your resume, fills in the
   application and puts it in your **Queue**. Nothing is sent at this step.
3. `WORKER_ANSWER_DRAFTS=on`: when an application asks a question you haven't answered before,
   Northstar drafts an answer from your own stories and puts it in your Queue for you to approve.
4. `WORKER_APPLY_BROWSER=on`: approved applications (by you, or by a rule you set to approve some
   for you) can now be sent, but only while **auto_apply** on the Health page is on. It also needs
   `WORKER_CHROMIUM_PATH`, the place Chromium is installed; ask for help with this step. Turn
   auto_apply on last, when you're ready. Applications you approved while it was off waited for a
   while; any that gave up show in Stuck work.

**To stop sending at once**, turn **auto_apply** off on the Health page: nothing is sent from the
next step on, with no restart. The Health page also has a switch for each kind of job board you
watch. To stop anything else, set its line in `.env.app` back to `off` and restart; work already
under way finishes, but nothing is sent while auto_apply is off.

## When something gets stuck

The Health page shows a **Stuck work** list: things Northstar tried several times and gave up on.
Each says what it was and why it stopped. For each one, choose **Retry**, **Skip** or
**Hand off**; the page says what happens next after you choose. Skip means it won't be tried
again.

An application that needs your hands (a CAPTCHA, a sign-in or a code to type in) shows on Today
under **Needs your hands**, with what to do. An application waiting for an answer only you can
give shows in Today's feed ("The application package needs you"), or, with answer drafts on, as a
drafted answer in your Queue.
