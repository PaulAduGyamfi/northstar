<div align="center">

# Northstar

### A local-first workspace for your job search

**Find jobs on company boards and in your Gmail alerts. Review applications, follow replies and interviews, and use Career DNA to see which skills your work demonstrates.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-6366f1.svg)](LICENSE)
[![Node 24](https://img.shields.io/badge/Node-24-38bdf8.svg)](.nvmrc)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-818cf8.svg)](tsconfig.base.json)
[![Local-First](https://img.shields.io/badge/Architecture-Local--First-34d399.svg)](docs/architecture/system-design.md)

[Getting started](#getting-started) · [Product tour](#product-tour) · [LinkedIn alerts](#linkedin-job-alerts-in-gmail) · [Chrome extension](#chrome-extension) · [Career DNA](#5-career-dna-and-grow) · [Key features](#key-features) · [Automation and privacy](#automation-and-privacy) · [Architecture](#architecture)

</div>

---

## Why Northstar?

Northstar brings employer postings and LinkedIn job alerts into one list. It scores openings against your preferences and prepares applications using your resume, work stories and saved answers. You can inspect the attachment, see why an application stopped and pick up where Northstar left off.

**Before adding your details**, decide whether Northstar may send applications. The built-in **Your profile only** rule is on by default. To explore without sending, open **Status → Pause or resume** and pause **Sending applications**. See [Automation and privacy](#automation-and-privacy) for the difference between pausing a rule and pausing sending.

## Product tour

These screenshots show the [Daylight interface](DESIGN.md) with sample jobs, messages and career history.

### 1. Activity

Start with **Up next** for the highest-priority action. **Finish setting up** opens the first unfinished profile step. Once you're set up, **See progress** shows work in flight. Look under **Finish it yourself** for employer steps that need you and **Needs your attention** for work that stopped.

**Fresh matches** shows up to three strong matches from the past 30 days without an application, ranked by freshness and fit. The dot on Jobs marks matches you haven't viewed in this tab. Change themes under **Account → Notifications & display**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/activity-dark.png">
  <img src="docs/screenshots/activity.png" width="100%" alt="Activity shows three fresh matches, five queued applications, twelve sent and two waiting for review.">
</picture>

### 2. Jobs

Select **Check now** on Jobs or Activity. Northstar checks employer boards that are due and searches your connected Gmail account for LinkedIn job alerts from the past 30 days. Select the listing count on the radar to see results while the scan continues.

**Jobs → For you** combines recent matches, LinkedIn jobs, incomplete postings and jobs you saved in one list. Each page shows up to 25 jobs. Choose a page number or type one in **Go to** at either end of the list.

**Saved by you** marks a job you added. **LinkedIn** shows where Northstar found a posting. A job can have both labels. The ring shows its fit score. Select the job title for details or **Open posting** for the original listing.

Type a title, company or location to see matches from the first letter. Northstar updates the list as you type and searches across all pages. Clearing the search keeps your filters and sort order. Sort by recommendation, fit, date or company. **Filters** lets you narrow the entire view by source, work type, score and recency. Changing a search, filter or sort returns you to page 1. **Clear all** keeps your sort order.

**Check now** also revisits [incomplete LinkedIn imports](#linkedin-job-alerts-in-gmail), even if no new email arrives. With a resume and job preferences saved, Northstar scores each complete posting as it arrives. Expand **Why this match** to see what went into a score. Select **Prepare an application** to start a draft. Expand **LinkedIn alerts → LinkedIn only** for the latest 20 unresolved postings. The 30-day totals separate repeat mentions, unchecked links, missing details and jobs without a score.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/jobs-dark.png">
  <img src="docs/screenshots/jobs.png" width="100%" alt="Browse jobs shows a saved Figma role and a Cloudflare LinkedIn job during a scan. Search, sort, filters and a jump to any of 31 pages sit above the results.">
</picture>

| To find | Choose |
|---|---|
| Recent strong matches without an application or confirmed duplicate | **Not applied** |
| Other recent roles that match your resume | **Worth a look** |
| Strong matches more than 30 days old | **Older** |
| All the jobs you saved, including older jobs and drafts | **For you → Filters → Source → Saved by you** |
| Jobs from LinkedIn | **Filters → Source → LinkedIn** |

**Received** shows when the alert arrived. **Posted** uses the employer's date. **First seen** tells you when Northstar found an undated posting.

For possible duplicates, compare both records. **Link and skip** keeps both histories and prevents a second application while the match is active. Choose **Not the same job** to dismiss a false match.

### 3. Applications and approvals

Under **Applications**, use **Live** to follow work in progress, **Queue** to prioritize jobs and **List** to search your records. Select the star to move an eligible job up the queue. A filled yellow star marks a priority. The circled minus asks for confirmation before removal. Choose **Put it back** to restore an eligible job.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pipeline-dark.png">
  <img src="docs/screenshots/pipeline.png" width="100%" alt="Applications queue with a starred Affirm role first, four other queued jobs and two applications that need a decision.">
</picture>

Select **Open the full page** to inspect an application. Expand **What happened** for the event history. **Open the resume** shows the current file when available. After submission, check **What was sent** for the approved copy, your answers and the employer's response. Northstar labels the copy **The resume we sent** only when the receipt confirms it.

In **Review**, check the destination, open the resume and choose **Show the answers** before approving. If a form needs more information, **Save and use this answer** saves your response for that job and requests preparation again. Your sending rules still apply.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/approvals-dark.png">
  <img src="docs/screenshots/approvals.png" width="100%" alt="Reviewing a GitHub application with options to inspect the resume and answers before making a decision.">
</picture>

<details>
<summary><strong>Review shortcuts, undo and reusable answers</strong></summary>

- The Review badge counts each pending task once. Select a question mark to see why the count is unavailable and retry. An approval notification opens the request in the signed-in app.
- Use `J` and `K` to move between rows. On a focused card ready for a decision, `A` approves and `N` selects **Not this one**. Press `U` during the two-minute undo window. Sending limits and pauses still apply afterward.
- For **Saved by a rule**, read the answer in context. **Answers opened** only records that you viewed it. Approve the application individually or choose **Verify & lock for batch** for an exact question and answer you trust. You still approve each batch. Remove a lock in Review or **Account → Application answers**.

</details>

### 4. Inbox and interviews

**Inbox** groups messages by application and shows recruiter grades and reply drafts. In **Inbox → Interviews**, confirm or dismiss calendar invites and open interview briefs.

With [separate Google permissions](docs/runbooks/beta.md#turning-things-on), approved replies go to Gmail Drafts and approved prep blocks go to Northstar's calendar. **You send each email yourself in Gmail.** If approved work is waiting, **Inbox** and **Interviews** show how to reconnect Google, resume paused writes or check again after a restart.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/inbox-dark.png">
    <img src="docs/screenshots/inbox.png" width="49%" alt="Inbox groups interview and scheduling messages by application.">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/interviews-dark.png">
    <img src="docs/screenshots/interviews.png" width="49%" alt="Interviews shows a Stripe invite awaiting confirmation and a confirmed Airbnb interview with a brief.">
  </picture>
</p>

### 5. Career DNA and Grow

Open **Career DNA** or **Grow** from the top of **Account** or the shortcuts on **Activity**. Add a resume to see your Career DNA report. The solid radar shows your current levels. Toggle **Your last report** to compare the dashed outline when a previous report exists. Select a strength to see how many examples support it. **What changed** summarizes the latest report.

**Top roles** shows the percentage of requirements your work covers across a role's jobs. In **Job requirements**, select a column to inspect a single employer and opening. The bars show matched requirements above the line and missing ones below it. Only jobs with usable counts appear. Use the arrow buttons or keyboard to move between jobs.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/career-dna-dark.png">
  <img src="docs/screenshots/career-dna.png" width="100%" alt="Career DNA compares six strengths with the previous report, ranks four roles and charts matched and missing requirements for 46 jobs.">
</picture>

Under **Next steps**, review strengths missing from your resume or turn a suggestion into a growth track. **Career DNA → Growth plan** brings tracks, weekly plans and check-ins together.

- **Projects and courses.** The [Chrome extension](#chrome-extension) can sync supported projects and Udemy progress. Removing a project link keeps past check-ins and stops updates. Paste the link again and choose **Track project** to restore it.
- **GitHub projects.** To attribute commits, open your public profile and select **Use this as my GitHub profile** in the extension. On a public repository, choose **Sync GitHub project**. Northstar checks up to two recent commits for evidence. To choose a milestone, sync a public commit or pull request page instead. For a pull request, Northstar inspects up to five of your commits from the first 100 and keeps up to two with code changes. Each sync updates the project snapshot. It skips private repositories and excludes stars, forks and language shares from skill ratings.
- **Work samples.** Add a commit, pull request, portfolio piece, certification, writing sample or case study. Describe private work without a link. Northstar stores these self-reported contributions locally and never fetches the links.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/grow-dark.png">
  <img src="docs/screenshots/grow.png" width="100%" alt="Grow shows a distributed cache project at 75% completion and Redis as a suggested skill from a course.">
</picture>

---

## Key features

### Job sourcing and matching

- **Job preferences.** Under **Account → Job preferences**, try “FDE” for Forward Deployed Engineer or “ICU nurse” for a specialty. Search places by city, borough, state or country. “Dallas, Texas” and “Dallas TX” both find Dallas, TX. You can add your own label. **Save choices** includes text still in the search boxes. Search runs locally using [O*NET® job titles](docs/occupation-data.md), [U.S. Census places](scripts/generate-preference-places.py) and [GeoNames](docs/geonames.md).
- **Employer boards.** Northstar checks Greenhouse, Lever, Ashby, SmartRecruiters, Workable and Workday on per-board schedules. It finds new companies through saved postings, Common Crawl's public web index, Hacker News and public feeds.
- **Gmail and Chrome.** [Import LinkedIn alerts](#linkedin-job-alerts-in-gmail) into Jobs, use **Add a job** or [save a posting from Chrome](#chrome-extension).
- **Fit and duplicates.** Expand **Why this match** to see the reasons for a score. Northstar checks posting IDs, URLs and text for duplicates. Optional OpenAI embeddings flag possible duplicates for review.
- **Company logos.** Northstar uses bundled logos or an authenticated logo service. An initial stands in when no logo is available.

### Tailoring, answers and applications

- **Resume tailoring.** Northstar checks wording changes against the layout of your uploaded PDF or DOCX. If it can't verify the changes, it keeps the original file. Text and Markdown imports produce a PDF with embedded Latin and extended Latin fonts. Northstar holds new files if the work history conflicts with your saved employment record. [Choose which file to send](#resume-setup).
- **Answer bank.** Draft screening answers from your stories and reuse approved answers for matching questions. Application-specific answers stay with that application.
- **Form filling.** Northstar can follow up to two unambiguous Apply links for the same job, wait for a late form and retry a temporary page load failure once. It checks contact details and profile answers against the form, including exact country and state choices. A local proxy checks public network addresses.
- **Company careers pages.** Paste a link to one open job. Northstar can follow up to two clear Apply links for the same posting, including a form embedded on the same site. American Express and JPMorgan Chase use Oracle's email verification flow on supported boards. Databricks and MongoDB links can open the employer’s official Greenhouse form. Confirm any required eligibility choices for that application. If the destination changes or the receipt is unclear, Northstar stops to avoid submitting to the wrong role or applying twice.
- **Hosted applications.** Northstar checks the employer and posting before preparing a recognized Lever or Workable link. Only compatible forms that post directly to that application qualify for this path. Custom widgets, a different destination or an unverified receipt can still require your help. Northstar never retries a submit click because a receipt is slow.
- **Questions in common.** In **Needs you**, check which jobs ask the same question. Choose to remember an answer for matching jobs or open one job to answer only for that role. Saving automatically requests preparation. **Try again now** remains available if the worker was offline. Your sending rules stay in force.
- **Human handoff.** On supported Ashby applications, you can [complete a reCAPTCHA or enter an email code](docs/runbooks/beta.md#live-verification-on-ashby) in the signed-in app before the countdown ends. Northstar waits for the receipt without pressing Submit again. Other challenges go to manual review. For eligible handoffs, use a short-lived code to let the extension prefill approved values.

### Inbox, recruiter replies and interviews

- **Message matching.** Northstar links email to applications using address tags, threads and verified sender domains.
- **Status updates.** Northstar updates an application automatically only when the sender domain and message pass its checks. When the evidence is unclear, it asks you first.
- **Recruiter replies.** Northstar grades recruiter emails from A to F and prepares replies and follow-ups. With write access, approved drafts appear in **Gmail Drafts** for you to send.
- **Interview prep.** Northstar detects upcoming interviews and proposes study blocks on a dedicated calendar.

### Safety and reliability

- **Recovery.** Temporal workflows revisit waiting decisions, including older approvals. After a worker outage, Northstar checks the latest approved package and skips replaced packages or applications where submission already started.
- **Unconfirmed submissions.** With Gmail connected and email status updates enabled, inbox checks also revisit older **Needs you** applications. If a verified receipt matches the latest submit attempt, the application moves to **Sent** and **Confirmed** automatically. This never presses Submit again. If the match is unclear, check the employer site or email before retrying.
- **Pause controls.** From **Status**, pause sending, email status updates, notifications or checks for specific job boards. Changes take effect at the next step.
- **Browser notifications.** Fixed messages for strong matches, waiting approvals and handoffs keep sensitive details out of notifications.
- **Model checks.** The shared LLM gateway uses versioned prompts with integrity checks and automated evaluations.

---

## Automation and privacy

| Control | What it does |
|---|---|
| **Your profile only** | Can approve eligible applications made from your own saved or previously approved details, even on a new form. A new account, terms acceptance, reworded resume or unreviewed draft falls outside this rule. Pause it from **Account → Automation → Sending without asking → Applications made only from your details** or **Status**. |
| **Sending applications** | Pauses application sending independently of approval rules. Turning off a rule affects future decisions and leaves previous approvals in place. Check pending work before resuming. |
| **Undo** | Application approvals have a two-minute window before submission can proceed. A saved inline answer also waits for its undo window before use. |
| **Other built-in rules** | Eligible prep plans, fixed follow-ups and fixed recruiter replies can be approved by default. Each rule has its own pause control. Gmail replies stop at the draft stage. |
| **Local data and integrations** | Postgres, Temporal and the app run locally. Configured features can send relevant data to Anthropic, Google, job sites and optional providers. Keep credentials, resumes, messages and logs private. |

See the [operator guide](docs/runbooks/beta.md) for setup, Google permissions and pause controls.

---

## Architecture

Northstar is a strict TypeScript monorepo backed by **PostgreSQL** (append-only domain events & state), **Temporal** (durable background workflows), **Next.js 16** ([Daylight](DESIGN.md) web app), **Playwright** (sandboxed browser submission behind a checking proxy), and a **Manifest V3 Chrome Extension**.

See [System design](docs/architecture/system-design.md#3-key-flows) for the current application, Gmail and Career DNA workflows. The [original architecture sketch](docs/architecture/system-architecture.svg) is historical and includes proposed services and earlier navigation.

<details>
<summary><strong>Monorepo package map (apps &amp; packages)</strong></summary>

| Path | Responsibility |
|---|---|
| [apps/web/](apps/web/) | Next.js web workspace (Activity, Jobs, Applications, Review and Inbox, plus Account, Interviews, Growth plan, Career DNA and Status) |
| [apps/api/](apps/api/) | Local HTTP API (`127.0.0.1`), passkey/session auth, extension key auth, logo proxy, and safe link fetching |
| [apps/worker/](apps/worker/) | Temporal worker running board polls, discovery, job pipeline, submissions, decision relay, inbox/calendar sync, and sweeps |
| [apps/extension/](apps/extension/) | Single and bulk job saving, employer link capture, form prefilling, Udemy progress, Claude artifact updates and public GitHub project sync |
| [packages/domain/](packages/domain/) | Pure domain logic: application state machine, approval policies, growth planner, interview prep, metrics |
| [packages/db/](packages/db/) | PostgreSQL schema, Drizzle migrations, row-locked transitions, and append-only write paths |
| [packages/sources/](packages/sources/) | ATS board polling, Common Crawl discovery, HN/RSS feeds, fit scoring, liveness checks, SSRF-safe `safeFetch` |
| [packages/profile/](packages/profile/) | Resume import, stories, citation-checked tailoring, answer bank, voice profile, Career DNA |
| [packages/pipeline/](packages/pipeline/) | Application package assembly and Approval Gate integration |
| [packages/gateways/](packages/gateways/) | Outbound boundary: Apply Gateway, browser form drivers, checking proxy, Gmail drafts, calendar prep, vault |
| [packages/inbox/](packages/inbox/) | Read-only Gmail and Calendar access, LinkedIn alert parsing, mail-to-application linking, verification codes and interview detection |
| [packages/funnel/](packages/funnel/) | LinkedIn alert imports and employer matching, funnel diagnostics, backfill reports and CLI runners (`inbox`, `interviews`, `prep`, `drafts`) |
| [packages/llm/](packages/llm/) · [packages/prompts/](packages/prompts/) | Single LLM gateway and hash-locked, versioned prompt templates |
| [evals/](evals/) | Automated LLM evaluation suites replayed in CI |

</details>

---

## Getting started

### Run Northstar locally

Follow the [first-time setup guide](docs/runbooks/beta.md#the-first-time) for Windows and Ubuntu on WSL. Start Docker Desktop with WSL integration enabled and install nvm. From the repository root in Ubuntu, run

```bash
nvm install
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm start
```

1. Save the sign-in key when it appears. Northstar creates local settings on first launch. Keep `.env` and `.env.app` private. You can skip the Anthropic key initially. Resume extraction and model-assisted drafting require it.
2. Open the printed URL (normally `http://northstar.localhost:3100`) and sign in. To explore without sending applications, pause **Sending applications** under **Status → Pause or resume** before adding your details.
3. Use the guide on **Activity** to add your [resume](#resume-setup), review contact details, choose job preferences and save work and visa answers for each country. A work story is optional. Reopen the guide and manage saved details in **Account → My profile**.
4. Open **Jobs** and select **Check now**. To include email alerts, [connect the Gmail account that receives them](#linkedin-job-alerts-in-gmail).

`pnpm start` checks for an existing listener and waits for the API, web app and worker to start and the web app to respond. A failed launch stops only its own processes. Run `pnpm beta:check` to diagnose setup issues.

### Resume setup

In **Account → Resume and tailoring**, save your current file under a role name before uploading another. **Use this resume** changes the active base across roles for future preparation. **Forget profile** removes the shortcut and keeps existing attachments.

In **Review**, open the resume to keep edits, restore your own wording or turn off added skills when present. A saved choice rebuilds the job resume. A waiting request keeps its file, so decline it and prepare again to use changes. Northstar can draft a letter when a supported form requires a letter file. Review shows which letter is attached.

In **Account → Resume and tailoring**, choose a PDF, Word document (`.docx`), text file or Markdown file up to 5 MB and select **Add**. Use a searchable copy for scans. Keep Northstar running while you use other pages. If an older import kept only the text, upload the PDF or DOCX again to preserve its layout.

- **Tailor the wording.** Word edits require LibreOffice (`soffice` on your path) for local layout checks. Check availability under Resume or Status. Without it, Northstar uses the original DOCX.
- **Send the original.** Enable **Use my file without tailoring** to attach your PDF or DOCX unchanged. The setting persists across uploads. Northstar still reads the file to build your profile. If a draft with an edited resume is awaiting approval, turn it down and prepare it again to use the original.
- **Review the file.** Comments, hidden text and metadata can travel with an attachment. Northstar checks Word files for these before import. PDFs and files it can't inspect are marked unchecked. Review the actual attachment before approval.

<details>
<summary><strong>Recover an upload, check missing details or remove a resume</strong></summary>

- Once the local API accepts the file, importing can continue through a page reload. The same tab can recover the result for up to 30 minutes after processing ends. Use **Check again** after a connection drop. If Northstar restarted or the result expired, check **Saved resume** before uploading again.
- Northstar checks extracted details against the file. It can keep a verified quote while dropping unsupported claims, skip an example if the quote fails, or omit an unverified link. Check the reported counts. The original PDF or DOCX stays intact.
- An unsuccessful extraction can trigger one more model call under the same spending and pause controls. An empty result never replaces your profile.
- **Remove selection** clears only the file you just picked. **Remove saved resume** asks for confirmation and stops future preparation until you upload another resume. Existing application attachments and history remain available.

</details>

### LinkedIn job alerts in Gmail

1. Follow the [Google read setup](docs/runbooks/beta.md#turning-things-on). Go to **Account → Connections → Gmail and Calendar** and connect the mailbox that receives your alerts. Read access is enough for importing.
2. [Set up the Chrome extension](#chrome-extension) and choose **Check now** on Activity or Jobs. Northstar checks Gmail for alerts from the last 30 days, even if no employer boards are due. The extension checks earlier imports, directly saved LinkedIn jobs and new arrivals in that window for missing company links and job details.
3. Watch the radar for progress. The extension reads one LinkedIn posting at a time without opening tabs or clicking Apply. If the **Apply on company website** link is missing, Northstar can still use the description with a previously verified link. In parallel, Northstar checks saved links against existing jobs and can read missing details from the public employer posting, even without Chrome. **Stop checking links** cancels both checks. Gmail and board scans continue.
4. In **Jobs → For you**, open **Filters** and choose **All sources** or **LinkedIn** under **Source**, then **Apply filters**. If a listing still has only a link, select **Open posting** and use **Save this job** in Chrome on the employer's page. Expand **LinkedIn alerts → LinkedIn only** to open postings without an external destination. Importing a job never starts an application.

LinkedIn can associate visits with your account. Automated access may violate its terms and lead to account restrictions. Sign-in, verification or a redirect stops the LinkedIn check. Disabling the extension prevents LinkedIn visits. **Check now** can still [read saved employer postings](docs/adr/0070-linkedin-recovery.md) without browser cookies. Scheduled inbox checks only import and match alerts.

**No listings?** Check that alerts arrived directly in the connected mailbox, outside Spam and Trash. Forwarded messages and unsupported email formats can be skipped. Open **Scan details** on the radar to check Status for paused Google reads or job feeds. See [alert troubleshooting and matching rules](docs/runbooks/beta.md#linkedin-job-alerts).

### Chrome extension

1. Run `pnpm start` or build just the extension with `pnpm --filter @northstar/extension build`. In `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select `apps/extension/dist`.
2. If you need an extension key, run `pnpm keys` privately. It generates both sign-in and extension keys. To keep your current sign-in, update only `NORTHSTAR_EXTENSION_TOKEN_SHA256` in `.env.app` with the new extension hash and restart Northstar.
3. In the extension's options, paste the corresponding **Extension key** and choose **Save settings**. Keep the key private.
4. Open a specific posting and select **Save this job**. On LinkedIn, the extension uses the visible **Apply on company website** link when it identifies one clear destination. For Easy Apply or a missing link, save from the employer's job page if available.

**Updating from an earlier version?** Restart the updated Northstar with `pnpm start`. If Chrome uses this checkout's `apps/extension/dist`, you can skip the ZIP. Click **Reload** in `chrome://extensions`, confirm version **0.5.3** and access to `www.linkedin.com`, then refresh the Northstar tab. Select **Check now** to retry missing details and grades on eligible imports from the last 30 days. Updating the extension alone won't run this check.

On other supported sites, you can still review and save up to 50 detected job cards at once.

### Finding jobs on employer boards and feeds

In **Jobs → Filters → Source**, choose **Employer boards only** to see jobs Northstar has found exclusively on employer boards. Jobs also seen in configured feeds, Hacker News or matched LinkedIn alerts are excluded even when they link to the employer. Other sites may still carry those jobs.

To add a permitted public feed, replace the example URL with its HTTPS address.
Use a URL without credentials, since watch URLs are stored and displayed.

```bash
pnpm --filter @northstar/sources jobs watch add https://jobs.example.com/feed --feed --tier 3
pnpm --filter @northstar/sources jobs poll
```

Tier 3 polls hourly. Each read processes one response, up to 2,000 entries.
Alongside RSS, Atom and JSON Feed, Northstar accepts Arbeitnow job-board JSON
(`data`) and schema.org JSON-LD (`@graph` containing `JobPosting` objects with
`url`, `title` and `hiringOrganization`). Structured entries with explicit payment
demands, expired deadlines or publication dates over 90 days old are skipped.
USD hourly and monthly ranges use 2,080 hours or 12 months per year. Other
currencies retain their published units. See [how coverage and expiry work](docs/adr/0060-job-channel.md).

### Developing & running checks

```bash
nvm use && corepack enable pnpm            # Node 24 + pinned pnpm
pnpm install --frozen-lockfile
pnpm turbo run lint typecheck test build   # Package checks
pnpm check                                 # Laptop-friendly concurrency (2 at a time)
```

---

CI also runs repository scans, boundary and parity tests, replay evaluations and Compose validation. See the [checks workflow](.github/workflows/checks.yml).

## Documentation

| Document | What's inside |
|---|---|
| [PRODUCT.md](PRODUCT.md) · [DESIGN.md](DESIGN.md) | Current web experience, navigation and Daylight design rules |
| [docs/00-vision.md](docs/00-vision.md) | Vision, success criteria, and core product principles |
| [docs/differentiators.md](docs/differentiators.md) | Product differentiators and strategic moat |
| [docs/requirements/](docs/requirements/) | Numbered capability requirements (`SRC-*`, `MAT-*`, `APPLY-*`, `INB-*`, `GRW-*`, `UX-*`, `RES-*`) |
| [docs/architecture/system-design.md](docs/architecture/system-design.md) | End-to-end architecture, workflows, data model, and sequence diagrams |
| [docs/adr/](docs/adr/) | Architecture Decision Records explaining every lasting technical trade-off |
| [docs/runbooks/beta.md](docs/runbooks/beta.md) | Day-to-day operator runbook, first-time setup, and troubleshooting |
| [docs/cost-model.md](docs/cost-model.md) | AI usage, metered rates, limits and a planning example |
| [docs/roadmap.md](docs/roadmap.md) | Phased delivery roadmap |
| [AGENTS.md](AGENTS.md) | Coding-agent rules, repo layout and the main commands |
| [docs/history/](docs/history/) | What each ticket built, by area, and the full command table |

---

<div align="center">
  <sub>Built with care under the <a href="LICENSE">Apache-2.0 License</a>. Public repository — all screenshots and fixtures use 100% synthetic data.</sub>
</div>

### Board checks and freshness

New watches may bring in older jobs. Northstar keeps undated inventory out of fresh alerts.
A board shows how many postings Northstar couldn't read on the last successful check.
Northstar keeps up to 500 automatically discovered boards per person. It stops watching
one after 30 complete checks without a match. Boards you add yourself stay on your list.

## Batch application notifications and offer a personal cover letter (NS-427)

Schedule one application approval notification per hour. Keep Approve for a single item. Group submitted applications and checked receipts at the first pass from 19:00 in ALERT_TIME_ZONE or UTC. Include unchecked receipts in attention. Offer a letter in Activity after two distinct drafts and remember dismissal.

## Handle calendar cancellations and distinguish Oracle sign-in from Submit (NS-429)

Offer manual completion for four additional site stops. Keep account attempts in pacing and record Oracle Submit at its own final press. Recognize a security code field. Show matching roles as proposals and accept at most one. Retire cancelled events and stale prep, including a missing calendar id.

## Validate stored plans and report read failures consistently (NS-430)

Complete the setup audit by validating weekly growth plans, returning 503 for unavailable database reads and routing runtime settings through configuration loaders.

## Check Applications overflow in real Chromium (NS-431)

Verify that Live, Queue and List stay within 320, 390 and 1280 pixel viewports, including the full segmented control. Use the actual view with compiled CSS in an offline browser.
Install Chromium with `pnpm --filter @northstar/gateways exec playwright-core install chromium` before running the browser tests.

## Review scanned résumé text locally before importing (NS-455)

Detect pages with no text and image pages with fewer than 40 non-space text characters. Read up to four such pages with bounded local tools and present an editable review before profile extraction. Preserve the original attachment. Reject missing, protected, oversized and unreadable input without updating the profile. A searchable copy is still required for independent attachment checks before sending.
Use optional Linux prlimit, Poppler pdftoppm and English Tesseract via pipes. Limit each process to 512 MiB, eight CPU seconds and ten elapsed seconds, with a 25-second scan budget. Keep only hashes and review tickets in memory for 30 minutes. Reviewed text follows the existing profile extraction route. No OCR service or new network access.

## Hold forms with required Greenhouse disclosures before approval (NS-457)

Inspect the separate demographic, compliance and data consent groups on Greenhouse forms. Keep voluntary questions optional. Stop required external disclosures before package assembly and at approval, and offer a link to finish by hand.

## Suggest likely reposts from local job details (NS-458)

Compare recent roles with existing applications before scoring. Offer one clear match for user review. Never merge based on the local score. Preserve dismissals and application history across detectors.
