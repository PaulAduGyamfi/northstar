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
  read your resume and to draft answers. It costs a little each time. To set the most it may
  spend in a day, remove the `#` in front of `LLM_DAILY_CAP_USD` in `.env.app` and set a dollar
  amount. You can start without one: the AI steps stay off until you add it.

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

3. Open the link it prints (`http://northstar.localhost:3100`) and sign in with your key. On
   Activity, choose "Add a passkey" so you can sign in without the key next time.

   Most of what Northstar prepares waits for you in **To approve**. A few things are approved by
   built-in rules from the start: an application whose every answer is already in your profile
   ("Your profile only"), and prep plans, follow-ups and recruiter replies (those only reach your
   calendar or Gmail drafts; nothing is emailed). To keep any application from going out while you
   look around, open **More** → **Status** and pause
   **Sending applications** under **Pause or resume**.

4. Follow **Get started** on Activity. It asks only for what Northstar can't know, and each step
   is one tap to the page that does it:

   - **Your resume**: pick the file (PDF, Word or text, up to 5 MB) and press Add. Northstar sends
     your resume's text to Claude to read it, and nowhere else. It needs your Claude key: if you
     skipped it, stop Northstar with Ctrl-C and run `pnpm start` again, and it asks.
   - **Your contact details** and **your postal address**, on one page.
   - **Two questions every form asks**: whether you can work in the country, and whether you need a
     visa sponsor.
   - **What jobs you want**: the job titles and places. Northstar finds companies hiring for them
     on its own, so you don't have to name any. To watch a company yourself as well, paste the
     link to its job list under **Settings** → **Companies to watch**.

   Everything else starts on. Get started shows another step only when something needs you, such as
   a switch you turned off, and says where to fix it.

5. Optional, also in Get started:

   - **Connect Gmail and Calendar**, so Northstar reads replies from companies and spots your
     interviews on its own. That needs a Google sign-in for reading, made once in Google Cloud:
     step 5 of "Turning things on" says how.
   - **Turn on notifications**, so your browser tells you when something needs you.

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

Since NS-398 every switch on **What Northstar does for you** starts on, so Northstar works fully
from the first start. Nothing goes out under your name without your OK: applications, answers and
replies still wait in **To approve** (unless you set a rule under "Send applications for me"), and
the pauses on the Status page still stop things at once. If you'd rather start slowly, turn the
switches off on that page and back on one at a time, giving each a day or two. The steps below say
what each one does and what it still needs from you. They take effect with no restart. To start
one off from the settings file, its line there must say `off`: an empty value counts as unset,
which is on. Two of them use paid AI once your Claude key is set (answer drafts and grading
recruiter emails), so set `LLM_DAILY_CAP_USD` and `LLM_MONTHLY_CAP_USD` in `.env.app` before you
add the key. Other settings are lines in `.env.app` (remove the `#` at the start and set it to
`on`); after changing `.env.app`, stop Northstar with Ctrl-C and run `pnpm start` again.

1. Checking for new jobs: in Northstar, open **Settings**, then **What Northstar does for you**,
   and check "Check company job lists for new jobs" is on. No file to edit and no
   restart: turned on, it starts within a minute (NS-351). Northstar checks the job boards you watch for new
   jobs on its own, scores them and tells you about fresh ones. With it on, close any
   `jobs run` you left open in a terminal: both would read the same boards. (`WORKER_BOARD_POLL=off`
   in `.env.app` starts it off instead; what you choose on the page wins.)
2. Preparing applications: in Northstar, open **Settings**, then **What Northstar does for you**,
   and check "Get applications ready for good jobs" is on. No file to edit and no
   restart: turned on, it starts within 10 minutes (NS-319). For good matches, Northstar tailors your
   resume, fills in the application and puts it in **To approve** for your OK. Nothing is sent at
   this step. The same page sets the most new applications in a day. (`WORKER_JOB_PIPELINE=off` in
   `.env.app` starts it off instead; what you choose on the page wins.)
3. Answer drafts: on the same page, "Draft answers to new questions" (on from the start). No
   restart (NS-319). When an application asks a question you haven't answered before, Northstar
   drafts an answer from your own stories and puts it in **To approve** for your OK. It uses paid
   AI (about 10 drafts a day) and needs your Claude key in `ANTHROPIC_API_KEY` in `.env.app`
   (if you add the key now, stop Northstar with Ctrl-C and run `pnpm start` again).
   (`WORKER_ANSWER_DRAFTS=off` starts it off instead.)
4. Sending applications: on the same page, "Send applications you approved" (on from the start). No
   restart: turned on, it starts within a minute (NS-319). Approved applications (by you, or by
   a rule you set to approve some for you) can now be sent, but only while **Sending
   applications** on the Status page isn't paused. It also needs `WORKER_CHROMIUM_PATH` in
   `.env.app`, the place Chromium is installed. `pnpm start` fills it in when it finds Chromium or
   Chrome; if it found none, ask for help with this step. It must be full Chromium, not Playwright's smaller "headless shell": that one sends
   on job sites Northstar knows but can't fill forms on other career sites, and the Status page
   says "Needs setting up" while it is named. After you set or change it, stop Northstar with
   Ctrl-C and run `pnpm start` again. (`WORKER_APPLY_BROWSER=off` starts it off
   instead.) Resume **Sending applications** last, when you're ready. Applications you approved
   while it was paused waited for a while; any that gave up show under **Needs your attention**.

5. Reading Gmail and Calendar on their own: Northstar checks your inbox every 15 minutes and your
   calendar every hour, so you don't have to run the two steps under "Steps you run yourself". It
   needs its own Google sign-in for reading, set up once: `GOOGLE_READS_OAUTH_CLIENT_ID` and
   `GOOGLE_READS_OAUTH_CLIENT_SECRET` (a second Google sign-in that can only read) in `.env.app`.
   In Google Cloud, enable the Gmail and Calendar APIs, create an OAuth client of type "Desktop
   app", add yourself as a test user, and paste its ID and secret there. (`pnpm start` already made
   `VAULT_MASTER_KEY_FILE`, the key that locks saved sign-ins: back up `~/.northstar/vault.key`.)
   Then stop Northstar with Ctrl-C and run `pnpm start` again.
   Then in Northstar open **Settings**, then **Gmail and Calendar**, and choose **Connect Gmail and
   Calendar**. Google asks once; Northstar can only read, never send or change anything. Sorting
   your email also needs your Claude key in `ANTHROPIC_API_KEY`. To stop it, choose **Disconnect**
   on the same page, or pause **Reading your Gmail and Calendar on its own** on the Status page. If Google stops
   accepting the sign-in (for example after you change your Google password), Activity and
   `pnpm beta:check` say "Reconnect Gmail and Calendar": open the same page and connect again.
   The same page has a second card, **Drafts and prep time** (NS-415), for letting Northstar put
   replies you approved in your Gmail drafts and prep time you approved on its own calendar, so you
   don't run `funnel drafts` or `funnel prep` for them. It needs a third Google sign-in app of type
   "Desktop app", never one of the two above: `GOOGLE_WRITES_OAUTH_CLIENT_ID` and
   `GOOGLE_WRITES_OAUTH_CLIENT_SECRET` in the same settings file, then restart. It asks only to
   write drafts and to add events to a calendar Northstar makes; it never sends an email, and you
   send each draft from Gmail yourself. Once allowed, Northstar checks every 5 minutes for replies
   and prep plans you approved and puts each in place once; pause it with **Putting approved drafts
   and prep time in Gmail and Calendar** on the Status page.
6. Planning interview prep on its own: once you confirm an interview, Northstar can plan prep time
   for it every hour and put each plan in **To approve**. It plans only from what it already knows
   and never writes your calendar (approved plans still go to your calendar through the prep step
   under "Steps you run yourself"). It is off until you set `WORKER_PREP_PLAN=on` and your time
   zone in `PREP_TIME_ZONE` (or `ALERT_TIME_ZONE`) in `.env.app`; then stop Northstar with Ctrl-C
   and run `pnpm start` again. Until then the Status page lists it as off.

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

Three more steps run in the same check, each on from the first start; turn any of them off in
**Settings** → **What Northstar does for you** (no restart; the next check uses it): "Grade emails from recruiters"
(paid AI, up to 10 a check), "Draft replies to recruiters" and "Follow up when a company goes
quiet". Replies to recruiters you graded A to D and follow-ups are approved by built-in rules
(up to 10 a day each; pause them in **Settings** → **Send applications for me**), the rest wait
under **To approve**, and nothing is sent: an approved one only goes into your Gmail drafts. To put the ones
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

Notifications tell your browser on this computer when something needs you. `pnpm start` makes
the keys they need the first time, so choose **Turn on notifications** on Activity, and allow them
when the browser asks. If you set `PUSH_VAPID_PUBLIC_KEY` empty in `.env.app` yourself, they stay
off: put back a key pair (the line under "Web push" in `.env.example` makes one), then stop
Northstar with Ctrl-C and run `pnpm start` again.

## Testing everything

Use this for your first full test. It says what to fill in, what each kind of job site does, what
to tick and where to look when something stops.

**Fill these in first.** All are under **Settings**:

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
- **Your cover letter** (optional). It is sent only where a form asks for one. Without one,
  Northstar writes a letter where a form requires it, when a Claude key is set (at most 3 a
  day). It is on from the start; turn off **Write cover letters** in "What Northstar does for
  you" to stop it.
- **What jobs you want** and **Companies to watch**, so Northstar finds jobs to score.
- **Gmail and Calendar** (optional). Step 5 of "Turning things on" says how.

**What each kind of job site does:**

- **Greenhouse:** Northstar fills the form and sends it after your OK, and it knows the page that
  says it was received.
- **Ashby:** the same. It picks your place from the site's own list and knows Ashby's "Your
  application was successfully submitted" page.
- **Other career sites** (a company's own page): Northstar fills the first page, and later pages
  with what you allowed. It can't yet tell whether the site took it, so after sending it shows
  under **Finish it yourself** for you to check it went through.
- **Google careers and Deloitte:** these need your own sign-in, so you apply yourself. The
  application page has the tailored resume to download and **Fill the form with the extension**.
  Sign in to the site, then paste the code into the extension on that tab; it fills the boxes it
  knows and never presses a button. When you're done, choose **I applied**.
- **Workday:** not ready yet. Its sign-up pages haven't been recorded, so Northstar doesn't
  prepare these, and preparing one yourself stops before anything opens.
- **Oracle:** Northstar signs in with the code the site emails you, fills every section after
  your OK and presses Submit once. It can't yet tell whether the site took it, so after sending it
  shows under **Finish it yourself** for you to check it went through. See "Oracle sites" below.
- **Lever, SmartRecruiters and Workable:** Northstar can't prepare these yet and leaves them out.

**What to tick in To approve.** Open **Show the resume** and **Show the answers** before you approve.
An application to a company's own career site is approved on its own card. Its answers may list
saved answers to sensitive questions with a box beside each. Tick only the ones you're happy for a
later page to get, then choose **Add the ticked answers**. It waits for your OK again.

A cover letter goes exactly as stored. A letter Northstar wrote says so on its card: choose **Show
the cover letter** and read it before you approve, on its own card. To send yours instead, add it
in Settings.

**When a form asks something Northstar can't answer:**

- **A question your saved answers don't cover.** With answer drafts on and a Claude key, Northstar
  drafts an answer. The application's page lists it under **Answers this job needs**: review each
  draft or write your own, then choose **Approve this answer**. In To approve, **Show the answer**
  has **Edit**, and the edited one waits for your OK again. A question only this job asks shows as
  "The job's question: …" and is never used for another job.
- **A question that needs one of your settings.** The page lists **Answers to add in Settings**,
  each linked to its question. Save it once and every form uses it.
- **A question Northstar can't fix.** The page shows **Or apply on the job site yourself** with
  the posting and your tailored resume. If you send it there, choose **I applied** at once, so
  Northstar doesn't prepare it again. Northstar never sends one it offered you this way without
  your own OK.
- **Another file**, such as a transcript. The page has **Files this job asks for**. Add each as a
  PDF while the application is still being prepared. The card in To approve says which files go.

**Oracle sites:**

- Oracle's form needs **Your postal address** (see "Fill these in first"). Northstar picks your
  country, ZIP code, city, state and county from the site's own lists, and your phone's country
  code from your phone number or your country. Write your country as the site lists it, such as
  "United States". Northstar types your street into the site's address box, and the site's own
  address hints may see it, as when you type it yourself. Northstar never picks one of them.
- The site signs you in with a code it emails you. Northstar reads that email itself, so connect
  **Gmail and Calendar** and add the company under **Company web addresses**.
- Its card in To approve says "Approving lets Northstar sign it as: …" with your name, without a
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
  card in To approve says so. If the site kept a resume from an earlier application, that one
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

**Same job twice.** With **Spot the same job posted twice** on, **How alike two jobs must be**
chosen (both in **What Northstar does for you**) and an OpenAI key in the settings file, Jobs
shows **These look like the same job** for pairs that read alike. Choose
**Not the same job** to hide a pair. Nothing is ever merged.

**Where stops show:**

- **Finish it yourself** on Activity: an application that needs your hands (a CAPTCHA, a sign-in,
  a question nobody answered, or a send to check). Its page shows **What the browser saw**. Where
  the form may have gone out, check before you send it again.
- **Needs your attention** on the Status page: work that gave up after several tries. A cover
  letter Northstar couldn't write shows here too. Some come at most once a day, such as new
  postings or scores that keep failing, or reading job descriptions that keeps failing. "When something gets
  stuck" below says what to do.
- **Notifications** in your browser: "Application sent" when Northstar sends one, and "A company
  wrote back" when a company answers about one of your applications.
- The rest of the Status page: anything paused, broken or still to set up.

## When something gets stuck

The Status page (**More** → **Status**) shows a **Needs your attention** list: things Northstar
tried several times and gave up on.
Each says what it was and why it stopped. For each one, choose **Try again**, **Stop trying** or
**I'll do it myself**; the page says what happens next after you choose. Stop trying means it won't be tried
again.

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

An application you need to finish yourself (a CAPTCHA, a sign-in or a code to type in) shows on
Activity under **Finish it yourself**, with what to do. An application waiting for an answer only
you can give shows in Activity's feed ("Northstar needs 2 things from you to finish this
application"; older ones say "The application package needs you"), or, with answer drafts on, as a
drafted answer in **To approve**.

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
2. **Send one real Greenhouse application (#76, #794).** This proves sending works end to end and
   sets how Northstar recognizes a sent application. What you do:
   - Pick a real Greenhouse job you want.
   - Turn on **Send applications you approved** and resume **Sending applications**, as step 4 of
     "Turning things on" says.
   - Let Northstar prepare the application, and approve it under **To approve**.

   What an agent records: only the structure of Greenhouse's "application received" page (its
   tags, marks and where the thank-you words sit), with every word of yours replaced by made-up
   text. Nothing personal is kept or committed: no name, email, job or company. That page sets
   the real confirmation check for Greenhouse; the general form filler (#113) and Workday accounts
   (#169) build on it. About 30 minutes.
3. **Connect Gmail and Calendar.** Without it, mail and interviews are read only when you run
   `funnel inbox` and `funnel interviews` yourself. Follow step 5 of "Turning things on": the read
   sign-in in `.env.app`, then **Settings** → **Gmail and Calendar** → **Connect Gmail and
   Calendar**. `pnpm beta:check` then says it is connected. About 20 minutes the first time.
4. **Re-record each AI helper once, so its cost is watched (#724).** No helper still runs on
   hand-written examples. But no saved baseline has its cost yet, so CI can't catch a helper that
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
7. **Try "Pre-fill" once (#161).** The next time an application from Greenhouse, Lever, Ashby or
   SmartRecruiters shows under **Needs your hands**, press **Pre-fill**. Copy the code, open the job's page in Chrome, and paste the code
   into the Northstar extension's **Fill this form**. Say on the issue whether it filled the form.
   About 10 minutes.
8. **Let Northstar make one test account on a Workday site (#568).** Northstar can't yet tell
   what Workday shows after each button (signed in, a wrong password, "check your email"). Seeing
   it once means making a real account under your name on a Workday career site you pick. Say yes
   or no on the issue, and name the site. About 20 minutes with an agent.
9. **Accept or change two decisions (ADR-0045 and ADR-0008).** Open
   `docs/adr/0045-obsidian-dark-look-and-three-tab-dock.md` (the dark look and the three-tab
   dock, already built) and `docs/adr/0008-observability-stack.md`. Say "accept", or what to
   change. About 10 minutes.
10. **Decide which AI helpers to turn on.** Their real recordings are in already. Say on each
    issue whether to turn it on. About 5 minutes each.
    - Resume rewording (#149).
    - Model help with job matching (#158).
    - Model help picking a sign-in code from an email (#164).
    - Drafting your one-line summary (#166).
11. **Grade 50 recruiter emails (#266).** Give 50 real recruiter emails your own A–F grade, so
    Northstar can measure how often it agrees with you. An agent makes the empty file in
    `evals/**/private/` (never committed); you paste the emails in yourself. Never paste them into
    a GitHub issue, and never run `--live` or `--record` on that file. About an hour.
12. **Pick how alike two jobs must be (#469).** This waits on an agent building the test set,
    who adds its one recording command here. Then put an OpenAI key in `.env.app`, run that
    command (less than a cent) and pick the number from its report. Then turn on **Spot the same
    job posted twice** under **Settings** → **What Northstar does for you**. About 15 minutes.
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
