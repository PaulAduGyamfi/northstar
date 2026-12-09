# Running Northstar (beta)

This is the setup guide the app points to. It is the whole routine: setting Northstar up once, starting it each day, turning its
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

6. **Switch off sending before anything else.** Open **More** → **Status** (`/health`). Under
   **Pause or resume**, choose **Pause** next to **Sending applications**, write why (for example
   "not ready yet") and choose **Pause** again. Everything starts on,
   and that one lets an approved application actually be sent. Keep it paused until you've watched
   a few applications go through **To approve**.

7. Tell Northstar about you. Add your resume in the app first: open Settings, then Your resume
   (`http://northstar.localhost:3100/settings/resume`), pick the file (PDF, Word or text, up to
   5 MB) and press Add. Northstar sends your resume's text to Claude to read it, and nowhere else.

   Then, still under **More** → **Settings**, add your name, email and phone under **Your contact
   details**, the jobs you want under **What jobs you want**, the companies whose jobs you want
   to hear about under **Companies to watch**, and whether you can work in the country and need a
   visa sponsor under **Answers for application forms**. For a company, paste the link to its job
   list on Greenhouse, Lever, Ashby, SmartRecruiters, Workable or Workday (for example
   `https://boards.greenhouse.io/<company>`).

   `pnpm start` says when something is still to set up. To see what, open a second Ubuntu
   terminal, `cd ~/projects/northstar` (leave `pnpm start` running in the first one) and run
   `pnpm beta:check`: each line says where to fix it.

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
Most are switches in Northstar's **Settings**, under **What Northstar does for you**: they take
effect with no restart. The rest are lines in `.env.app` (remove the `#` at the start and set it to
`on`); after changing `.env.app`, stop Northstar with Ctrl-C and run `pnpm start` again.

1. Checking for new jobs: in Northstar, open **Settings**, then **What Northstar does for you**,
   and tap **Turn it on** under "Check company job lists for new jobs". No file to edit and no
   restart: it starts within a minute (NS-351). Northstar checks the job boards you watch for new
   jobs on its own, scores them and tells you about fresh ones. With it on, close any
   `jobs run` you left open in a terminal: both would read the same boards. (`WORKER_BOARD_POLL=on`
   in `.env.app` still works as the starting setting; what you choose on the page wins.)
2. Preparing applications: in Northstar, open **Settings**, then **What Northstar does for you**,
   and tap **Turn it on** under "Get applications ready for good jobs". No file to edit and no
   restart: it starts within 10 minutes (NS-319). For good matches, Northstar tailors your
   resume, fills in the application and puts it in **To approve** for your OK. Nothing is sent at
   this step. The same page sets the most new applications in a day. (`WORKER_JOB_PIPELINE=on` in
   `.env.app` still works as the starting setting; what you choose on the page wins.)
3. Answer drafts: on the same page, tap **Turn it on** under "Draft answers to new questions". No
   restart (NS-319). When an application asks a question you haven't answered before, Northstar
   drafts an answer from your own stories and puts it in **To approve** for your OK. It uses paid
   AI (about 10 drafts a day) and needs your Claude key in `ANTHROPIC_API_KEY` in `.env.app`
   (if you add the key now, stop Northstar with Ctrl-C and run `pnpm start` again).
   (`WORKER_ANSWER_DRAFTS=on` still works as the starting setting.)
4. Sending applications: on the same page, tap **Turn it on** under "Send applications you
   approved". No restart: it starts within a minute (NS-319). Approved applications (by you, or by
   a rule you set to approve some for you) can now be sent, but only while **Sending
   applications** on the Status page isn't paused. It also needs `WORKER_CHROMIUM_PATH` in
   `.env.app`, the place Chromium is installed; that one stays in the file, so ask for help with
   this step. It must be full Chromium, not Playwright's smaller "headless shell": that one sends
   on job sites Northstar knows but can't fill forms on other career sites, and the Status page
   says "Needs setting up" while it is named. After you set or change it, stop Northstar with
   Ctrl-C and run `pnpm start` again. (`WORKER_APPLY_BROWSER=on` still works as the starting
   setting.) Resume **Sending applications** last, when you're ready. Applications you approved
   while it was paused waited for a while; any that gave up show under **Needs your attention**.

5. Reading Gmail and Calendar on their own: Northstar checks your inbox every 15 minutes and your
   calendar every hour, so you don't have to run the two steps under "Steps you run yourself". It
   needs its own Google sign-in for reading, set up once: `GOOGLE_READS_OAUTH_CLIENT_ID` and
   `GOOGLE_READS_OAUTH_CLIENT_SECRET` (a second Google sign-in that can only read), and
   `VAULT_MASTER_KEY_FILE` (the file with the key that locks saved sign-ins) in `.env.app`. Ask for
   help with that the first time, then stop Northstar with Ctrl-C and run `pnpm start` again.
   Then in Northstar open **Settings**, then **Gmail and Calendar**, and choose **Connect Gmail and
   Calendar**. Google asks once; Northstar can only read, never send or change anything. Sorting
   your email also needs your Claude key in `ANTHROPIC_API_KEY`. To stop it, choose **Disconnect**
   on the same page, or pause **Reading your Gmail and Calendar on its own** on the Status page. If Google stops
   accepting the sign-in (for example after you change your Google password), Today and
   `pnpm beta:check` say "Reconnect Gmail and Calendar": open the same page and connect again.

**To stop sending at once**, pause **Sending applications** on the Status page: nothing is sent
from the next step on, with no restart. The Status page can also pause new jobs from each kind of
job board you watch. To stop anything you turned on in **Settings** → **What Northstar does for
you**, turn it off on that same page: what you choose there wins over `.env.app`. To stop anything
else (for example checking job boards), set its line in `.env.app` back to `off` and restart; work
already under way finishes, but nothing is sent while Sending applications is paused.

## Steps you run yourself

Once you connect Gmail and Calendar (step 5 above), Northstar checks your inbox and your calendar
on its own, and you only need the other steps here. Running a check by hand as well does no harm.
These aren't automatic yet: run each one when you want it, in a second Ubuntu terminal
(`cd ~/projects/northstar`), while `pnpm start` keeps running in the first. The inbox and calendar
steps sign in to your Google account each time (a browser window opens and asks), so they need
Northstar's Google sign-in set up once: `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`
in `.env.app`. Ask for help with that the first time, but never paste the secret itself into a
chat or a message: it goes only in `.env.app`.

### Check your inbox

Finds new emails about your applications since the last check, sorts them (a reply, an interview
invite, a recruiter) and puts them in the **Inbox** tab. It only reads your email; nothing is
sent or changed in Gmail. To sort them, it sends the text of job-related emails to Claude, and
nowhere else.

```bash
pnpm --filter @northstar/funnel funnel inbox
```

It prints how many emails it found and sorted. Then open the **Inbox** tab. The first check reads
the last 7 days.

Three more steps can run in the same check, each off until you turn it on in **Settings** → **What
Northstar does for you** (no restart; the next check uses it): "Grade emails from recruiters"
(paid AI, up to 10 a check), "Draft replies to recruiters" and "Follow up when a company goes
quiet". Replies and follow-ups only wait under **To approve**; nothing is sent. To put the ones
you approve in your Gmail drafts, see the next step.

### Put approved replies in Gmail drafts

Takes each reply and follow-up you approved under **To approve** and puts it in your Gmail drafts,
once each. It never sends anything: you open Gmail and send each draft yourself.

```bash
pnpm --filter @northstar/funnel funnel drafts
```

It asks Google to let it write drafts (a browser window opens), only when one is waiting. That
needs Gmail drafts allowed on Northstar's Google sign-in, and **Gmail drafts** not paused on the
Status page. Ask for help with that the first time.

### Check your calendar for interviews

Looks at the next 30 days of your Google Calendar for interviews with companies you've applied to,
and lists them under **More** → **Interviews** for you to confirm. It only reads your calendar.

It knows a company only by its email address, so first tell it each company's email domain (the
part after the `@`, such as `example.com`). List your companies and their ids, then add a domain:

```bash
pnpm --filter @northstar/sources jobs domains
pnpm --filter @northstar/sources jobs domains add <company id> <domain>
```

Then check the calendar:

```bash
pnpm --filter @northstar/funnel funnel interviews
```

### Add the skills you're building

**Grow** (under **More**) tracks time on the skills you're building. Open **Grow**, then **Add
your skills and projects** (or **Change your skills and projects** once you have some). Give each
one a name, say what it is and how much it matters, and add a next step, a goal and steps along
the way if you like. Press **Save**. Below the list, **How much time you have** sets the hours you
can spend each week.

Each Monday, press **Plan my week** on Grow, so Grow has a plan to count against and last week has
a review.

If you prefer the terminal, the same lists still work from a file (`data/growth.txt`, one skill per
line, as `profile growth tracks set` describes) with
`pnpm --filter @northstar/profile profile growth tracks set data/growth.txt` and
`pnpm --filter @northstar/profile profile growth plan`.

### Turn on notifications

Notifications tell your browser on this computer when something needs you. They need a pair of
keys you make once:

1. In `.env.example`, under "Web push", find the line that starts with `#   node -e`. Copy it
   without the `#` and the spaces after it, and run it. It prints two lines.
2. In `.env.app`, find the three `PUSH_VAPID_` lines. Remove the `#` at the start of each. Replace
   the first two with the two lines the command printed, and set `PUSH_VAPID_SUBJECT` to `mailto:`
   followed by your email address. Set all three together: with only some of them, Northstar stops
   and names the one that's missing.
3. Restart Northstar, then choose **Turn on notifications** on Today.

## When something gets stuck

The Status page (**More** → **Status**) shows a **Needs your attention** list: things Northstar
tried several times and gave up on.
Each says what it was and why it stopped. For each one, choose **Try again**, **Stop trying** or
**I'll do it myself**; the page says what happens next after you choose. Stop trying means it won't be tried
again.

An application you need to finish yourself (a CAPTCHA, a sign-in or a code to type in) shows on
Activity under **Finish it yourself**, with what to do. An application waiting for an answer only
you can give shows in Activity's feed ("Northstar needs 2 things from you to finish this
application"; older ones say "The application package needs you"), or, with answer drafts on, as a
drafted answer in **To approve**.
