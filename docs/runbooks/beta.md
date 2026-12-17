# Running Northstar (beta)

Use this guide to set up Northstar, start it each day and resolve problems. Run the commands
in the Ubuntu terminal from the `northstar` folder unless a step says otherwise.

## The first time

You need, once per computer:

- **Windows with WSL** (Ubuntu). Open the Ubuntu terminal for every command below.
- **Docker Desktop**, installed and open. In its Settings, tick "Use the WSL 2 based engine", and
  under Resources → WSL integration, turn it on for Ubuntu. Without that, Northstar can't find
  Docker even though it's installed.
- **nvm**, the tool that installs Node.js (nvm's own page shows the one command that installs it).
- **A Claude API key** from the Anthropic Console (console.anthropic.com) for paid tasks such as
  reading your resume and drafting answers. You can skip the key on first start, set your
  [AI budgets](../cost-model.md) in `.env.app`, then restart to add the key.

Then:

1. Get the code and its tools:

   ```bash
   mkdir -p ~/projects && cd ~/projects
   git clone https://github.com/PaulAduGyamfi/northstar.git
   cd northstar
   nvm install && corepack enable pnpm
   pnpm install --frozen-lockfile
   ```

2. Start Northstar:

   ```bash
   pnpm start
   ```

   The first time, it sets itself up. It makes the two settings files (`.env` and `.env.app`)
   with new passwords and keys, and gives Northstar's own database login its password. It also
   finds Chromium or Chrome if one is installed, for sending applications. Never share or commit
   those two files. Then:

   - It asks for your Claude API key. Paste it and press Enter (it doesn't show as you type), or
     just press Enter to skip it for now: it asks again each time you start Northstar until you
     add one.
   - It prints your **sign-in key** once. Keep it somewhere safe, such as a password manager:
     it isn't saved anywhere you can read it again (`pnpm keys` makes a new one).

   It never changes a value you already set. If it stops with a problem, it says in one sentence
   what to do. Do that, then run `pnpm start` again. Keep `.env` once it is made: the database
   keeps the first password it was given, so a new `.env` can't open the database you already
   have.

3. Open the link it prints (`http://northstar.localhost:3100`) and sign in with your key.
   Open **Account** → **Security** and choose **Add a passkey** if your browser
   supports it. You'll need the key again to add the passkey.

   **Before you explore**, open **Status** → **Pause or resume** and pause
   **Sending applications** if you want to prevent live submissions. Leave it paused until
   you're ready, even if setup suggests resuming it.

   By default, **Applications made only from your details** can send strong matches using
   your saved details and approved answers, up to 25 a day. Review this switch and any
   separate rule you set under **Account** → **Automation** → **Sending without asking**. Built-in rules can
   also approve interview prep, follow-ups and recruiter replies. You send emails yourself
   from Gmail. Review items waiting for your OK under **Review**.

4. Open **Activity**. The profile guide starts with what you still need.
   **Finish later** puts it away. Choose **Resume setup** or go to
   **Account** → **My profile** to come back. You can still use the rest of the app.

   - **Your resume**: pick the file (PDF, Word or text, up to 5 MB) and press Add. Northstar sends
     your resume's text to Claude to read it, and nowhere else. It needs your Claude key: if you
     skipped it, stop Northstar with Ctrl-C and run `pnpm start` again, and it asks.
   - Check the name, email and phone found on your resume. Correct them before you save.
     A street address can wait until a job asks for it.
   - Choose your work country and check your right to work there. Answer separately for
     visa sponsorship now and in the future. Save each country on its own.
   - Add an optional work story. Choose a resume line and tell Northstar what you did.
     You decide which facts to keep for future drafts.
   - **Job preferences**: the job titles and places. Northstar finds companies hiring for them
     on its own, so you don't have to name any. To watch a company yourself as well, paste the
     link to its job list under **Account** → **Job preferences** → **Companies to watch**.

   Under **Applications** → **Needs you**, look for **Questions in common**.
   Check the jobs listed before you choose to remember an answer. You can also open
   one job to answer just for that role. Saving asks Northstar to check matching jobs
   again. If it cannot start right away, the saved answer stays in place for the next
   run. Sending follows your existing rules.

   **Get started** also points out switches that are off or services that need setup.

5. You can also choose these optional steps there.

   - **Connect Gmail and Calendar**, so Northstar reads replies from companies and spots your
     interviews on its own. That needs a Google sign-in for reading, made once in Google Cloud:
     step 5 of "Turning things on" says how.
   - **Turn on notifications**, so your browser tells you when something needs you.

## Every day

```bash
pnpm start
```

Open `http://northstar.localhost:3100`. The account icon opens **Account**. Change the theme
under **Notifications & display**. The status label opens system details and pause controls.
Company logos help identify employers. If a logo is unavailable, look for the initial.

- **Activity** shows new matches and work that needs you. **See progress** opens the live
  view. For applications a rule approved, look under **Going out by themselves** and choose
  **Undo** within two minutes of approval to return one to **Review**. Expand **This week
  & results** for interviews and outcomes or **Activity history** for recent events.
- **Jobs** shows scan progress and the full list of matches. **Check now** checks watched
  boards that are due and searches Gmail for [LinkedIn job alerts](#linkedin-job-alerts).
  **Scan details** opens Status. Expand **Why this match** for the
  reasons behind a score or use **Add a job** to add a posting.
- **Applications** has **Live**, **Queue** and **List** views. In **Queue**, select the star
  to prioritize preparation. A filled yellow star marks a priority job. Select it again to
  clear it. The star disappears once the application is waiting for approval.
  To remove a job, select the circled minus and confirm **Yes, remove it**. Use **Put it back**
  to return a removed job to the queue while its posting is still open.
- **Review** combines approvals, steps on job sites and applications needing input.
  A question mark means a count is unavailable. The tasks that could be read are still shown.
- **Inbox** includes **Messages** and **Interviews**. A dot signals suggested status changes.
- Open **Account** for resume, job preferences, application answers and automation shortcuts.
  Open **Career DNA** from Account or Activity, then choose **Growth plan**.

**Stopping and troubleshooting**

- To stop Northstar, press **Ctrl-C** in that terminal, once. Your data is kept. Always stop it
  this way rather than closing the window, so nothing is left running.
- To also stop the database and services (for example before shutting the computer down), run
  `pnpm stop`. Your data is kept.
- Northstar no longer runs a file store or Grafana (NS-473). If you started it before that, run
  `docker compose -f docker-compose.yml down --remove-orphans` once (never with `-v`) to remove
  their old containers. Your data is kept.
- If something goes wrong, Northstar prints one plain sentence saying what to do. pnpm sometimes
  adds a line of its own underneath, such as `ELIFECYCLE Command failed with exit code 1`. You can
  ignore that line: the sentence above it is the one that matters.
- If you ask for help in a public place (a GitHub issue, a forum), don't paste the lines labelled
  `[server]`, `[app]` or `[worker]`, your sign-in key or anything from `.env` or `.env.app`:
  describe what you saw instead.

## Turning things on

Open **Account** → **Automation**. The switches on **What Northstar does for you**
start on. You can turn them off and enable one at a time. Changes here take effect without a
restart and override `.env.app`. To start a switch off from the file, use `off`. An empty value
uses the default. After editing `.env.app`, stop Northstar with Ctrl-C and run `pnpm start` again.

To budget for paid tasks such as drafting answers and grading recruiter emails, uncomment
`LLM_DAILY_CAP_USD` and `LLM_MONTHLY_CAP_USD` in `.env.app` and set dollar amounts. High-priority
work such as job matching pauses at 125% of either budget. Calls in progress can still
finish. See [AI costs and limits](../cost-model.md) for details.

1. **Checking for new jobs.** Turn on **Check company job lists for new jobs**. Within a minute,
   Northstar starts checking watched boards, scoring new jobs and alerting you to fresh ones.
   A separate `jobs run` terminal is safe: only one check runs at a time, and the other says
   another check is running.
   `WORKER_BOARD_POLL=off` starts this off.
2. **Preparing applications.** Turn on **Get applications ready for good jobs**. Within 10
   minutes Northstar starts preparing strong matches. It tailors your resume and fills in the
   application. Set the daily preparation limit on this page. Applications that no rule approves
   wait in **Review**. `WORKER_JOB_PIPELINE=off` starts preparation off.
3. **Drafting answers.** Turn on **Draft answers to new questions** to draft from your
   resume and stories. This uses paid AI for about 10 drafts a day and needs your Claude key
   in `ANTHROPIC_API_KEY`. Review the drafts in **Review**. Check **Grounded
   answers** under **Account** → **Automation** → **Sending without asking** if you've enabled automatic
   approval for some answers. `WORKER_ANSWER_DRAFTS=off` starts drafting off.
4. **Sending applications.** Turn on **Send applications you approved**. Within a minute,
   Northstar can send applications approved by you or by a rule if **Sending applications**
   is active under **Status** → **Pause or resume**. It needs `WORKER_CHROMIUM_PATH`
   in `.env.app`. `pnpm start` fills it in when it finds Chromium or Chrome. If it found none,
   ask for help setting the path to full Chromium. Playwright's smaller headless shell sends
   on known sites but can't fill forms on other career sites. Status shows **Needs setting up**
   while that shell is selected. Restart after changing the path. `WORKER_APPLY_BROWSER=off`
   starts sending off. Resume **Sending applications** last, when you're ready for pending
   approvals to take effect. Check **Needs your attention** for any that timed out.
5. **Reading Gmail and Calendar.** Northstar checks your inbox every 15 minutes and your
   calendar hourly once connected. In Google Cloud, enable the Gmail and Calendar APIs,
   create a **Desktop app** OAuth client for reading and add yourself as a test user.
   Put its ID and secret in `GOOGLE_READS_OAUTH_CLIENT_ID` and `GOOGLE_READS_OAUTH_CLIENT_SECRET`
   in `.env.app`. Use a separate client for manual commands. Back up `~/.northstar/vault.key`
   securely. This key protects saved sign-ins and `pnpm start` sets `VAULT_MASTER_KEY_FILE`
   to its path.

   Restart, then open **Account** → **Connections** → **Gmail and Calendar** and choose
   **Connect Gmail and Calendar**. This connection is read-only. Sorting email also needs
   `ANTHROPIC_API_KEY`. To stop reads, choose **Disconnect** or pause **Reading your Gmail and
   Calendar on its own** on Status. If Activity or `pnpm beta:check` says **Reconnect Gmail
   and Calendar**, return to this page and connect again.

   To save approved replies as drafts and put prep blocks on Northstar's own calendar, create
   another **Desktop app** client just for writes. Use `GOOGLE_WRITES_OAUTH_CLIENT_ID` and
   `GOOGLE_WRITES_OAUTH_CLIENT_SECRET` in `.env.app`. Keep this client separate from both
   reads and manual commands. Restart and choose **Let Northstar add approved drafts and
   prep time** under **Drafts and prep time**. Northstar checks for approved items every five
   minutes and saves each once. Send drafts yourself in Gmail. To stop these writes, pause
   **Putting approved drafts and prep time in Gmail and Calendar** on Status.
6. **Planning interview prep.** Once you confirm an interview, Northstar can plan prep time
   for it each hour. To enable planning, set `WORKER_PREP_PLAN=on` and your time zone in
   `PREP_TIME_ZONE` (or `ALERT_TIME_ZONE`) in `.env.app`, then restart. To review each plan in
   **Review**, turn off **Interview prep time** under **Account** → **Automation** → **Sending without asking**.
   Approved plans reach Northstar's calendar through **Drafts and prep time** or `funnel prep`.

**To stop sending**, pause **Sending applications** under **Status** → **Pause or
resume**. The pause applies from the next step, without a restart. It can't recall submissions.
You can also pause individual job boards there. Turn off other features under **Account** →
**Automation** or, for file-only options, set their lines in `.env.app` to `off`
and restart.

### LinkedIn job alerts

Connect the Gmail account that receives your alerts in step 5 above.
**Check now** on **Jobs** or **Activity** searches the past 30 days even when
no employer boards are due. It reuses successful imports and retries missed emails.
The scheduled inbox check reads up to 20 messages every 15 minutes, newest first.
Scheduled checks and the manual inbox command never open LinkedIn.

**Before checking company links**, be aware that the Chrome extension requests
LinkedIn postings in the background. LinkedIn may associate visits with your
account. Automated reads may violate its terms and lead to account restrictions.
Disabling the extension prevents LinkedIn visits. **Check now** can still read a
saved public employer posting or the employer's recruiting platform. Those sites
can see the request, including your IP address. Northstar sends no browser cookies.

1. [Set up the extension](../../README.md#chrome-extension) in Chrome. After an update,
   run `pnpm start` to rebuild `apps/extension/dist` and start Northstar. If Chrome
   loaded a different folder, load this checkout's `apps/extension/dist` instead.
   Click **Reload** in `chrome://extensions`, confirm version **0.5.3** and refresh
   the local Northstar page. Check that Chrome allows the extension to access
   Northstar and `https://www.linkedin.com`.
2. In the same Chrome profile, open `http://northstar.localhost:3100` and click
   **Check now**. The extension checks one posting at a time in the background,
   including earlier imports missing a company link or description. A saved link
   lets it recover details even when LinkedIn omits the Apply button.
   The extension never opens a tab or runs LinkedIn's page scripts. If a link
   or description needs those scripts, open the posting and use **Save this job**.
3. Follow the radar as Northstar also checks saved postings. Select the listing count
   to open **Jobs → For you**. Under **Filters → Source**, select
   **All sources** or **LinkedIn** and choose **Apply filters**. The
   **Employer boards only** filter hides jobs also found in alerts. Results appear
   as company links arrive.

**Stop checking links** cancels both the LinkedIn and saved employer checks.
Closing the initiating tab stops only the LinkedIn check. Gmail and board scans
run independently. Scheduled inbox checks never start either lookup.

**Open posting** goes straight to the employer. The extension reads a
clear **Apply on company website** link without clicking Apply. Open **LinkedIn alerts → LinkedIn only** for up to 20 recent
postings without an employer link. Waiting counts include unchecked links and
missing details. Scoring is a separate step.
**Received** refers to the email date. The extension also reads the description,
title, company and location when available in the selected posting.
With a saved resume and preferences, each complete job gains its grade and
**Why this match** while the scan continues. **See the job** opens the
description. **Prepare an application** adds the job to the usual queue.
A link alone never starts an application. The radar counts usable
alert destinations across the 30 days. The list also includes board jobs and
combines duplicates before showing up to 25 jobs per page.

- **Company link but no job details** — Update Northstar and the extension together.
  **Check now** retries active imports and incomplete saves from the last 30 days
  even with no new mail. Northstar can reuse an existing job when its role,
  company and posting match. Otherwise it looks for a public job description.
  If the page needs scripts or a sign-in, open the company posting yourself and
  choose **Save this job** there. A link alone cannot support a grade.
- **No grade on a complete job** — Check your saved resume and job preferences.
  Once both are saved, choose **Check now**. Northstar retries missing grades
  for recent, complete LinkedIn imports locally without another visit.
- **Company link check stopped** — Open LinkedIn yourself to check for a sign-in
  or verification request. After resolving it, select **Check now** again.
  Completed links remain available. A later check tries unseen postings first.
- **Extension unavailable** — Check the extension key in Options, then reload
  the extension and refresh Northstar. You can also use **Save this job** on an
  individual posting. If the extension finds the company link, a later import
  can reuse it.
- **No alerts found** — Confirm that the connected Gmail account has recent
  messages from LinkedIn Job Alerts outside Spam and Trash.
- **Check failed or paused** — Follow the link to **Status** or **Google settings**.
  Check the Gmail connection and the Google reads and job feeds switches.
- **Alerts found but no imported emails** —
  Only LinkedIn Job Alerts delivered directly to your mailbox
  and authenticated by Gmail qualify. Forwarded copies may fail these checks.
- **Emails but no listings** — The parser expects English plain-text cards with
  a View job link. Other formats may be skipped.
- **Listings but no matches** — Keep board polling and company discovery on.
  Discovery prioritizes employer names among indexed boards and still checks
  your search preferences. You can also add an employer's board manually.
  A later inbox pass checks for a unique employer, role and location match.
  A match can supply job details when the extension can't read them.

Pausing job feeds or Google reads stops new alert reads and company lookups.
Pausing the radar animation only changes the display. See the
[Gmail import rules](../adr/0063-linkedin-email-alerts.md),
[browser lookup rules](../adr/0068-linkedin-company-links.md),
[job detail and scoring rules](../adr/0069-linkedin-job-details.md) and
[saved posting checks](../adr/0070-linkedin-recovery.md).

## Steps you run yourself

If you connected Google in step 5, Northstar checks Gmail and Calendar automatically.
**Drafts and prep time** also handles approved drafts and prep blocks if you enabled it.
To run these tasks yourself, keep `pnpm start` running and open a second Ubuntu terminal in
`~/projects/northstar`. The manual Google commands open a browser for sign-in. Set
`GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` in `.env.app` once.
Keep the secret there and never paste it into a chat or message.

### Check your inbox

This checks for job emails since the last check, or the last seven days on the first run.
It can send application-related email text to Claude for sorting. LinkedIn alerts use a separate 30-day search and a local parser. This command only reads Gmail.

```bash
pnpm --filter @northstar/funnel funnel inbox
```

Open **Inbox** for the results. The same check can grade recruiter emails
(paid AI, up to 10 per check), draft replies and prepare follow-ups. Change these switches in
**Account** → **Automation** before the next check.

Built-in rules can approve replies to recruiters graded A to D and follow-ups, up to 10 of
each per day by default. Change those rules in **Account** → **Automation** → **Sending without asking**.
Review other drafts under **Review**.

### Put approved replies in Gmail drafts

This saves each approved reply and follow-up once in your Gmail drafts. Open Gmail to review
and send each draft yourself.

```bash
pnpm --filter @northstar/funnel funnel drafts
```

It asks Google to let it write drafts (a browser window opens), only when one is waiting. That
needs Gmail drafts allowed on Northstar's Google sign-in, and **Gmail drafts** not paused on the
Status page. Ask for help with that the first time.

### Check your calendar for interviews

Looks at the next 30 days of your Google Calendar for interviews with companies you've applied to,
and lists them under **Inbox** → **Interviews** for you to confirm. It only reads your calendar.

Add the company's email domain (the part after `@`, such as `example.com`) under **Account** →
**Connections** → **Company web addresses**. You can also list companies and add a
domain by ID in the terminal.

```bash
pnpm --filter @northstar/sources jobs domains
pnpm --filter @northstar/sources jobs domains add <company id> <domain>
```

Then check the calendar:

```bash
pnpm --filter @northstar/funnel funnel interviews
```

### Add the skills you're building

Open **Activity** → **Career DNA** after adding your resume. Adding it again updates the report.
Select a strength on the chart to jump to its evidence count in **Strength breakdown**.
When available, turn on **Your last report** to compare levels or open **What changed**.
Select a role in **Top roles** to see skill gaps and **View jobs**. In **Job requirements**,
use the arrows to compare matched and missing requirements for each posting. Under **Next
steps**, look for strengths missing from your resume or open **Build new skills** and choose
**Make it a growth track** to save a suggestion in **Growth plan**.

**Growth plan** (under **Career DNA**) tracks time on the skills you're building. Open **Growth plan**, then **Add
your skills and projects** (or **Change your skills and projects** once you have some). Give each
one a name, say what it is and how much it matters, and add a next step, a goal and steps along
the way if you like. Press **Save**. Below the list, **How much time you have** sets the hours you
can spend each week.

With Northstar running and **Save to Northstar** set up in Chrome, **Growth plan** can also
track progress.

- Watch lessons in the Udemy course player to update **Udemy courses** automatically.
  To refresh manually, choose **Sync Udemy course** in the extension. Finished sections
  can unlock skills.
- The extension updates **AI projects** automatically on `claude.ai/artifact/` pages,
  `claude.site` and its subdomains. On other HTTPS project pages, choose **Sync AI project**
  in the extension to read visible progress. You can also paste a link into **Growth plan** and
  choose **Track project**. **Sync now** checks the saved link for updates.
- **Remove** drops the project and its track but keeps past check-ins. Later syncs won't
  restore it. Paste the link again and choose **Track project** to start a new track.

Each Monday, press **Plan my week** on **Growth plan**, so it has a plan to count against and
last week has a review.

If you prefer the terminal, the same lists still work from a file (`data/growth.txt`, one skill per
line, as `profile growth tracks set` describes) with
`pnpm --filter @northstar/profile profile growth tracks set data/growth.txt` and
`pnpm --filter @northstar/profile profile growth plan`.

### Turn on notifications

Notifications tell your browser on this computer when something needs you. `pnpm start` makes
the keys they need the first time. Open **Account** → **Notifications & display**.
Choose **Turn on notifications** and allow them when the browser asks.
If you set `PUSH_VAPID_PUBLIC_KEY` empty in `.env.app` yourself, they stay
off: put back a key pair (the line under "Web push" in `.env.example` makes one), then stop
Northstar with Ctrl-C and run `pnpm start` again.

## Testing everything

**Applications can go to real employers during a test.** Keep **Sending applications**
paused until you're ready. To review applications yourself, open **Account** → **Automation**
→ **Sending without asking** and turn off both **Applications made only from your details** and any
rule you set under **Your own rule**. Check for previously approved applications before
resuming.

**Fill these in first.** Open **Account**. Find contact details and a cover letter under **Profile & documents**. Use **Application answers** for saved answers and **Connections** for Google and job sites.

- **Your resume.** Northstar tailors it for each job.
- **Your contact details.** Your name, email and phone. The same page has **Your postal address**;
  fill it in now, since some job sites' forms ask for it.
- **Answers for application forms.** Your right to work and whether you need sponsorship (the
  "Get started" list asks for both). Fill in **Where do you live now?** the way job sites list
  places, such as "Springfield, Ohio, United States". Ashby's location box takes only that answer,
  and only when its own list shows the same words. Answer the Yes or No questions too, such as
  "Are you 18 or older?". A form that asks one you left empty stops for you.
  Choosing hybrid or on-site lets Northstar answer Yes to a simple question about working
  in person. If the question names an office, its city must match your saved location.
  Your choice alone cannot answer how many days you can attend or whether you will relocate.
- **Cover letter** (optional). It is sent only where a form asks for one. Without one,
  Northstar writes a letter where a form requires it, when a Claude key is set (at most 3 a
  day). To stop automatic drafting, turn off **Write cover letters** under **Account** →
  **Automation**.
- **Job preferences** for matching. Use **Companies to watch** to add specific boards.
- **Gmail and Calendar** (optional). Step 5 of "Turning things on" says how.

**What each kind of job site does:**

- **Greenhouse**. Northstar fills the form and sends it after approval. It checks the
  confirmation page for a receipt.
- **Ashby**. Northstar picks your location from the site's list and looks for a receipt.
  If the site flags an invalid answer after sending or shows no clear receipt, open **What the
  browser saw** on the application and review the saved picture if available. Check the site
  or your email before trying again to avoid a duplicate.
- **Other career sites**. Northstar fills the first page and uses approved answers on later
  pages. It confirms submission when the form disappears and a new receipt appears at a
  different path on the same host. If the result is unclear, open **Activity** → **Finish
  it yourself** and check the site or your email before submitting again.
- **Google careers and Deloitte:** these need your own sign-in, so you apply yourself. The
  application page has the tailored resume to download and **Fill the form with the extension**.
  Sign in to the site, then paste the code into the extension on that tab; it fills the boxes it
  knows and never presses a button. When you're done, choose **I applied**.
- **Workday:** once Gmail and Calendar are connected, Northstar prepares a Workday job whose links
  all name one application page. Its account step usually stops for you under **Finish it
  yourself**, since what Workday shows after each button isn't recorded yet. Other sites behind
  an account wall are still left out.
- **Oracle:** Northstar signs in with the code the site emails you, fills every section after
  your OK and presses Submit once. It can't yet tell whether the site took it, so after sending it
  shows under **Finish it yourself** for you to check it went through. See "Oracle sites" below.
- **Lever and Workable:** Northstar prepares a link it can tie to one posting's own application
  form. **SmartRecruiters:** Northstar can't prepare these yet and leaves them out.

**What to tick in Review.** Open **Open the resume** and **Show the answers** before you approve.
An application to a company's own career site is approved on its own card. Its answers may list
saved answers to sensitive questions with a box beside each. Tick only the ones you're happy for a
later page to get, then choose **Add the ticked answers**. It waits for your OK again.

A cover letter goes exactly as stored. A letter Northstar wrote says so on its card: choose **Show
the cover letter** and read it before you approve, on its own card. To send yours instead, add it
under **Account** → **Profile & documents** → **Cover letter**.

**When a form asks something Northstar can't answer:**

- **A question your saved answers don't cover.** With answer drafts on and a Claude key, Northstar
  drafts an answer. The application's page lists it under **Answers this job needs**: review each
  draft or write your own, then choose **Save and use this answer** (or **Save and remember
  this answer** to reuse it). In Review, **Show the answer**
  has **Edit**, and the edited one waits for your OK again. A question only this job asks shows as
  "The job's question: …" and is never used for another job.
- **A question that needs one of your settings.** The page lists **Answers to add in Settings**,
  each linked to its question. Save it once and every form uses it.
- **A question Northstar can't fix.** The page shows **Or apply on the job site yourself** with
  the posting and your tailored resume. If you send it there, choose **I applied** at once, so
  Northstar doesn't prepare it again. Northstar never sends one it offered you this way without
  your own OK.
- **Another file**, such as a transcript. The page has **Files this job asks for**. Add each as a
  PDF while the application is still being prepared. The card in Review says which files go.

**Oracle sites:**

- Oracle's form needs **Your postal address** (see "Fill these in first"). Northstar picks your
  country, ZIP code, city, state and county from the site's own lists, and your phone's country
  code from your phone number or your country. Write your country as the site lists it, such as
  "United States". Northstar types your street into the site's address box, and the site's own
  address hints may see it, as when you type it yourself. Northstar never picks one of them.
- The site signs you in with a code it emails you. Northstar reads that email itself, so connect
  **Gmail and Calendar** and add the company under **Company web addresses**.
- Its card in Review says "Approving lets Northstar sign it as: …" with your name, without a
  click. Approving signs the company's e-signature statement with that name. The statement's
  words are the company's own and aren't shown on the card: read them on its site first if you
  want to. Approve only if that is right. The same name goes in the site's preferred name box.
- If you saved details on the site from an earlier application (your education, say), Northstar
  leaves them as they are and sends them with this one. An answer the site kept that you never
  approved still makes it stop for you before Submit.
- After Submit it shows under **Finish it yourself** for you to check it went through, until a
  real confirmation page is recorded.

**Oracle: what to watch on your first real run.** These are what a live Oracle site may do that
the recorded pages and tests don't show. Each one stops the run safely and keeps what the
browser saw (**What the browser saw** on the application's page); none sends anything twice.

- **The code email.** Northstar waits only for mail from the company web addresses you saved, or
  an address under one, such as mail.<company>.com (your example came from one of those). Save the
  company's address before you approve. If another company's code comes from somewhere else,
  Northstar never sees it and the run stops for you: tell an agent who sent it.
- **Your resume and other files.** Northstar doesn't upload files on Oracle sites yet, and the
  card in Review says so. If the site kept a resume from an earlier application, that one
  goes, not the one tailored for this job. If none is kept and the site asks for one, or for a
  cover letter, the run stops on the first page.
- **Education.** If you never applied on this site, it asks you to add your education first.
  That form isn't recorded, so the run stops on that page.
- **Answers the site kept, and your title.** Gender, race, veteran status or a title it kept from
  before, which you never approved here, make the run stop before Submit. Clear them on the site,
  or apply there yourself. Northstar never picks a title (Mr., Ms. and the like), so a site that
  requires one stops on the first page.
- **Address Line 1.** Its suggestions come from Oracle's map service. Northstar types the line
  and leaves them alone; if the list stays open over the next boxes, the run may stop there.
- **Your state and phone.** The state list shows the short code, such as "NY". Save your state
  that way. Check the phone box doesn't show the country code twice ("+1 +1 …"). If the country
  code box shows only "+1" after the pick, the run stops on the first page.
- **County and the last page's questions.** Neither is in the recorded pages. Northstar fills a
  County box only from the county you saved with your address. The equal-opportunity questions
  (gender, race, veteran status) on the last page stay empty when they are optional. If either is
  required, the run stops before Submit: answer them on the site and choose **I submitted it**.
- **A list that loads slowly.** Northstar waits about 5 seconds for a list's rows, types the
  whole value once more for a list that answers only a whole value (such as ZIP codes), and
  opens a list with its own arrow button when typing doesn't. A slower site stops the run.
- **A stop part way.** Each section saves on the site when Northstar presses Next, so a stop
  leaves a draft there that your next visit picks up. Northstar won't send that application again
  by itself: finish it on the site (it emails you a new code), then choose **I submitted it**.
- **Another kind of Oracle link.** Only links shaped `<company>.fa.<region>.oraclecloud.com`
  are read as Oracle. Others go to the general filler, which stops for you.

**Saved jobs.** Choose **Remove** on a saved job or draft and confirm. This clears it
from Saved jobs. It can still appear in matches. Applications and their history stay in
place. Save the link again in the app or extension to put it back.

**Same job twice.** Northstar checks for repeat postings in the background. To compare
similar wording too, turn on **Spot the same job posted twice**, set **How alike two jobs
must be** in **Account** → **Automation** and add an OpenAI key to `.env.app`.
The queue uses likely matches to avoid repeat applications. You don't need to review pairs.

Browser notifications include **Application sent** and **A company wrote back**.
Open **Status** to check what's paused, broken or still to set up.

## When something gets stuck

**Needs your attention** appears on **Activity** and **Status** when work gets
stuck. Each row explains what stopped, why and when. Open the job title or the suggested
link to check the application or fix a setting first. The icons act on that item.

- **Try again** (circular arrow) requests another attempt where supported. Some tasks wait
  for their next scheduled check. Read the message after choosing to see what happens next.
- **Stop trying** (slashed circle) closes this item without deleting the application.
  Scheduled checks can still run.
- **I'll do it myself** (hand) records your choice. Follow the instructions to finish the task.

### Live verification on Ashby

Keep Northstar open and signed in while an approved Ashby application goes out. If a supported
reCAPTCHA or email check appears after Submit, choose **Verify**. Check **View application**
to make sure it is the right job. Click the puzzle in Northstar or type one digit in each box.
You can also paste the whole code. If the site doesn't say how many digits, the panel starts
with six boxes. Use **Digits** to change the count. Press **Verify email** to send the code.

The timer shows how long Northstar can keep that browser open. Both checks share up to two
minutes. The site can end a check sooner. Closing the panel doesn't pause the timer. Northstar
waits for Ashby's receipt and never presses Submit twice. If the timer runs out or the check
closes, check Activity and your email before trying again. Live checks need the API and worker
to run under the same local user with the same temporary directory on Linux. Use a trusted
local account. Other programs running as that user can access the verification connection.

The puzzle updates as you tap. If a tile changes while you wait, check your picks and tap
again if needed. A lost connection can hide the result of a tap. Northstar refreshes the
picture without repeating that tap. If no panel appears, check **Finish it yourself**.
Only enter an email code for the application shown. Never enter a password or sign-in code.

### Finish an application manually

**Activity** → **Finish it yourself** covers applications that need a sign-in, a CAPTCHA, a
code or a submission check. If Northstar may have pressed send, open **What the browser saw**
and check the job site or your email. Choose **It went through** only after confirming receipt.
Choose **It didn't go through, prepare it again** only if you're sure the application wasn't
sent. If you're unsure, wait before trying again.

For missing answers, expand **Activity history** or open the application in **Applications**.
Check **Review** for drafts that need your OK.

## Things only you can do

Most of what is left waits on you. Each step needs your own account or your key, costs a little
money, or is a decision. The steps that make Northstar sturdier come first, then the ones that
unblock new work. Each item names its issue on GitHub where there is one; tick it off there when
you're done. The eval commands below call Claude with made-up examples only, so nothing of yours
is sent. They need your Claude key in `.env.app`.

1. **Name full Chromium for the worker.** Sending needs `WORKER_CHROMIUM_PATH` in `.env.app`,
   the place full Chromium is installed (never Playwright's smaller "headless shell"). Step 4 of
   "Turning things on" says how. Then run `pnpm beta:check`: it says when the path is missing or
   names the headless shell. Until then the Status page says "Needs setting up". About 15
   minutes, with an agent's help the first time.
2. **Verify one real Greenhouse application (#76, #794).** Pick a job you want. Follow
   [Testing everything](#testing-everything) to disable automatic approvals and check for
   pending sends. Have Northstar prepare the application and review it under **Review**. When ready, enable sending as in step 4 of "Turning things on" and approve
   that application. Check the receipt before any further attempt.

   If an agent records a confirmation page for testing, keep only the page structure and use
   made-up text. Never commit the screenshot, your details, the job or the company. Allow
   30 minutes.
3. **Connect Gmail and Calendar.** Without it, mail and interviews are read only when you run
   `funnel inbox` and `funnel interviews` yourself. Follow step 5 of "Turning things on": the read
   sign-in in `.env.app`, then **Account** → **Connections** → **Gmail and Calendar** →
   **Connect Gmail and Calendar**. Check the connection with `pnpm beta:check`. Allow 20 minutes.
4. **Re-record each AI helper once, so its cost is watched (#724).** Three helpers still run on
   hand-written examples: `cover-letter`, `form-map` and `interview-brief-summary`. Record them too.
   And no saved baseline has its cost yet, so CI can't catch a helper that
   suddenly costs much more. For each helper, run one command, then hand the changed files
   (`evals/<name>/`) to an agent for a pull request (`main` takes changes only through one):
   `pnpm --filter evals eval <name> --record --update-baseline`
   Use one run, not a recording and then a separate live run: a second run can cost a little
   differently, and CI compares against this one. The names are `answer-draft`, `job-extract`,
   `job-match`, `mail-classify`, `positioning-thesis`, `profile-extract`, `question-confirm`,
   `recruiter-extract`, `reply-draft`, `resume-tailor`, `story-draft` and
   `verification-extract`. Do `profile-extract` after step 5. If a helper passes fewer cases than
   its old `baseline.json` says, keep its old files and say so on #724. About 5 minutes and a few
   cents each.
5. **Fix the two-column resume case (#133).** Paste the text from the issue into the
   `two-column-pdf` case in `evals/profile-extract/cases.jsonl`. Then run
   `pnpm --filter evals eval profile-extract --record --update-baseline` and hand the files to an
   agent, as in step 4. The baseline should go from 7 of 8 to 8 of 8. About 10 minutes.
6. **Check one reply case (#394).** Run
   `pnpm --filter evals eval reply-draft --live` three times. On the issue, say how many of the
   three runs printed `FAIL salary-question`, and paste that line. About 10 minutes.
7. **Try "Pre-fill" once (#161).** Under **Activity** → **Finish it yourself**, choose
   **Pre-fill** when offered for an application that hasn't gone out. Copy the code, open
   the job in Chrome and paste it into **Fill this form** in the Northstar extension.
   Check the answers before submitting. Report on the issue whether it filled the form.
   About 10 minutes.
8. **Let Northstar make one test account on a Workday site (#568).** Northstar can't yet tell
   what Workday shows after each button (signed in, a wrong password, "check your email"). Seeing
   it once means making a real account under your name on a Workday career site you pick. Say yes
   or no on the issue, and name the site. About 20 minutes with an agent.
9. **Accept the decisions that have shipped.** [The acceptance batch](../adr/acceptance-batch-2026-12.md)
   lists every decision still marked Proposed or with no status, with where its code is. Say
   which to accept. Two need a choice: [the observability stack](../adr/0008-observability-stack.md)
   is only partly built, and [the obsidian look](../adr/0045-obsidian-dark-look-and-three-tab-dock.md)
   was replaced by Daylight. About 15 minutes.
10. **AI helpers.** Picking a sign-in code from an email (#164) and drafting your one-line
    summary (#166) are on by default with a Claude key; pause either on Status. Resume rewording
    (#149) stays off while **Applications made only from your details** is on, so a reworded
    resume always waits for your OK. Pause that rule to turn rewording on. Model help with job
    matching (#158) has its recordings but nothing turns it on yet.
11. **Grade 50 recruiter emails (#266).** Give 50 real recruiter emails your own A–F grade, so
    Northstar can measure how often it agrees with you. An agent makes the empty file in
    `evals/**/private/` (never committed); you paste the emails in yourself. Never paste them into
    a GitHub issue, and never run `--live` or `--record` on that file. About an hour.
12. **Pick how alike two jobs must be (#469).** Put an OpenAI key in `.env.app`, run
    `pnpm --filter evals eval dupes --record` (less than a cent) and pick the number from its
    report. Then turn on **Spot the same job posted twice** under **Account** → **Automation**.
    About 15 minutes.
13. **Let an agent tighten the shell-command guard (#381, really NS-264).** Agents may not change
    `.claude/hooks/` without you. Say yes or no on the issue; if yes, approve the edit when it
    asks. About 5 minutes.
14. **Look at the dependency updates (#769, #558, #345).** Dependabot opened them for the npm
    packages, the compose images and the GitHub Actions. Agents may not change those, so each
    needs your review and merge. About 10 minutes each.

Waiting on you, but not needed for the beta:

- **Share card for Career DNA (#54) and a public Career DNA page (#55):** where a public page
  would live, and whether to launch one at all.
- **Copy saved job-site passwords to 1Password (#137):** you chose 1Password and said to wait.
  Say "go" when you want it.
