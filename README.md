<div align="center">

# Northstar

### A local-first workspace for your job search

**Find matches, review what goes into each application, and follow replies and interviews. Use Career DNA to see which skills your work demonstrates and where to build more evidence.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-6366f1.svg)](LICENSE)
[![Node 24](https://img.shields.io/badge/Node-24-38bdf8.svg)](.nvmrc)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-818cf8.svg)](tsconfig.base.json)
[![Local-First](https://img.shields.io/badge/Architecture-Local--First-34d399.svg)](docs/architecture/system-design.md)

[Why Northstar](#why-northstar) · [Product Tour](#product-tour) · [Career DNA](#5-career-dna-and-grow) · [Key Features](#key-features) · [Automation and privacy](#automation-and-privacy) · [Architecture](#architecture) · [Getting Started](#getting-started)

</div>

---

## Why Northstar?

Follow a job from discovery to submission and see where it needs your help. Northstar checks company boards, scores jobs against your preferences, and prepares applications using your resume, stories and saved answers. When a form needs a new answer or a site asks you to take over, the app shows the next step. **Save and use this answer** stores confirmed input for that job immediately and requests preparation; sending still follows your application approval rules.

**Before adding your details**, decide whether Northstar may send applications. The built-in **Your profile only** rule is on by default. To explore without sending, open **Status → Pause or resume** and pause **Sending applications**. See [Automation and privacy](#automation-and-privacy) for the difference between pausing a rule and pausing sending.

## Product tour

These screenshots show the [Daylight interface](DESIGN.md) with sample jobs, messages and career history.

### 1. Activity

Start with **Strong matches**, **In queue**, **Sent** and **Needs review**. **Up next** points to a priority action when there is one. **Finish setting up** opens the first unfinished profile step; required setup instructions stay visible on Activity. Check **Finish it yourself** for handoffs and **Needs your attention** for work that stopped. Open a linked application or fix, then choose **Try again**, **Stop trying** or **I'll do it myself** as appropriate. The same attention list is available under **Status**.

**Fresh matches** shows up to three strong matches from the last 30 days without an application, ranked by freshness and fit. The dot on Jobs marks matches you haven't viewed in this tab. Open the account icon and go to **Notifications & display** to change themes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/activity-dark.png">
  <img src="docs/screenshots/activity.png" width="100%" alt="Activity shows three fresh matches, five queued applications, twelve sent and two waiting for review.">
</picture>

### 2. Jobs

**Recent** shows strong matches from the last 30 days in pages of 25. **Not applied** hides jobs with applications and confirmed duplicates. **Worth a look** shows other recent jobs with a résumé match. **Older** keeps strong matches beyond 30 days available. When the employer gives no date, **First seen** tells you when Northstar found the job.

**Check now** checks due employer boards and searches your connected Gmail for the past 30 days of LinkedIn job alerts. **Scan details** opens Status. Review the employer, role, location and fit, then open the listing for more detail. You can also add a job link or save a posting from the Chrome extension.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/jobs-dark.png">
  <img src="docs/screenshots/jobs.png" width="100%" alt="Jobs lists Tesla, Twitch and T-Mobile openings. Why this match is expanded to explain the top role’s fit score.">
</picture>

### 3. Applications and approvals

Use **Applications** to search and filter your records or follow work in progress. For eligible queued applications, the star changes preparation priority. A filled yellow star means the job is prioritized. The circled minus asks for confirmation before removal. You can put an eligible application back in the queue.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pipeline-dark.png">
  <img src="docs/screenshots/pipeline.png" width="100%" alt="Applications queue with a starred Affirm role first, four other queued jobs and two applications that need a decision.">
</picture>

Open **Review** for pending decisions, missing application details and steps on employer sites. The badge counts each pending task once. If a question mark appears, hover over it or select it to see why the count is unavailable and retry. Check the resume, answers and destination when reviewing an application. Use `J` and `K` to move between rows. On a focused card ready for a decision, `A` approves and `N` selects **Not this one**. Use `U` while undo is available. During the two-minute undo period, the application and approved short answers show how much time is left. When the timer ends, other sending limits and pauses still apply. An approval notification opens the request for review in the signed-in app. Packages that use a rule-banked answer show **Saved by a rule**. Open **Show the answers** and check the text for that job. Approve it individually or choose **Verify & lock for batch** on a reusable answer you trust. Only that exact question and answer can qualify for manual batches. You still approve the batch. Remove the lock in Review or Settings → Application answers. **Answers opened** records that the text was shown; it does not mean the facts were verified. The batch list explains which items still need this review.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/approvals-dark.png">
  <img src="docs/screenshots/approvals.png" width="100%" alt="Reviewing a GitHub application with options to inspect the resume and answers before making a decision.">
</picture>

### 4. Inbox and interviews

**Inbox** connects job-related messages to applications and shows recruiter grades and reply drafts. **Inbox → Interviews** lets you check upcoming interviews and preparation. With separate Google permissions, approved replies go to Gmail Drafts and approved prep blocks go to Northstar's calendar. You send the email yourself in Gmail. Status, Inbox and Interviews show read access separately from draft and prep access, including reconnect needs and approved work waiting to be saved. Inbox, Interviews and Review show when approved work is waiting behind a pause or a stopped worker. Resume the relevant control there or restart Northstar on your computer if background work has stopped.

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

Under **Next steps**, review strengths missing from your resume or turn a suggestion into a growth track. **Career DNA → Growth plan** brings tracks, weekly plans and check-ins together. The extension can sync supported project and Udemy progress. On a public GitHub project, enter your GitHub name and click **Sync GitHub project**. Career DNA shows linked code changes and source links beside project stats. It checks up to two recent commits; stars, forks and whole-project language shares are not skill ratings. Private projects are not read. Under **Work samples**, add a specific GitHub commit or pull request, a portfolio piece, writing or a case study. Describe private work without a link. Northstar keeps these contributions as self-reported evidence locally and never fetches the links. Removing a project link keeps its past check-ins and stops updates from restoring it. Paste the link again and choose **Track project** to restore it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/grow-dark.png">
  <img src="docs/screenshots/grow.png" width="100%" alt="Grow shows a distributed cache project at 75% completion and Redis as a suggested skill from a course.">
</picture>

---

## Key Features

### Job Sourcing & Intelligence
- **Job preferences for every profession** — In Account → Job preferences, try “engineering” for specific roles, “FDE” for Forward Deployed Engineer, or “ICU nurse” for a specialty. Search places by city, borough, state or country. “Dallas, Texas” and “Dallas TX” both find Dallas, TX. You can add your own label. Save choices includes text still in the search boxes. Place names stay together and work arrangements stay separate. Search runs locally using [O*NET® job titles](docs/occupation-data.md), [U.S. Census places](scripts/generate-preference-places.py) and [GeoNames](docs/geonames.md).
- **Direct ATS polling** across Greenhouse, Lever, Ashby, SmartRecruiters, Workable, and Workday on per-board schedules.
- **Autonomous company discovery** from saved postings and Common Crawl's public web index, plus Hacker News "Who is hiring?" and RSS/Atom/JSON feeds.
- **Save to Northstar for Chrome** lets you save a single posting or review and save up to 50 detected job cards on the current page.
- **Duplicate detection** uses posting IDs, URLs and text similarity. Optional OpenAI embeddings flag possible duplicates for review.
- **Company logos & clean descriptions** — Bundled employer marks, an authenticated logo proxy and an initial fallback accompany structured job descriptions.

### Tailoring, Answer Bank & Assisted Apply
- **Truth-anchored resume tailoring** — Preserves the uploaded PDF or DOCX and checks wording changes against its layout. When a change cannot be verified, the original file goes out unchanged. Text and Markdown imports still use the generated PDF.

  After upgrading, upload your PDF or DOCX again under Settings → Your resume. Previous imports kept only the text. Upload a clean copy since comments, hidden text and metadata may travel with the file. DOCX edits require LibreOffice (soffice on PATH) for local before-and-after checks. Without it, Northstar uses the original DOCX. Review the exact attachment before approval.
- **Answer bank** — Draft screening answers from your stories and reuse approved answers for matching questions. Application-specific answers stay with that application.
- **Multi-ATS & general-form submission** — Deterministic ATS adapters plus a hardened general form filler isolated behind a local checking proxy (public-IP-only DNS verification, WebRTC leak guard, per-host circuit breakers).
- **Approval backlog recovery** — Background delivery cycles through waiting decisions so older applications can keep moving even when many newer decisions have already finished.
- **Immediate retry** — After supplying missing details, use **Try again now**. A completed attempt can restart that day, and repeated clicks share the active attempt. Northstar checks that the pipeline pool is running before reporting immediate work.
- **Human handoff** — After Submit on supported Ashby applications, [complete a reCAPTCHA or enter an email code](docs/runbooks/beta.md#when-something-gets-stuck) in the signed-in app before the countdown ends. Northstar waits for the receipt without pressing Submit again. Other challenges go to manual review. For eligible handoffs, use a short-lived code to let the extension prefill approved values.

### Inbox, Recruiter Concierge & Interviews
- **Google reads** link email to applications using address tags, threads and verified sender domains. Writing drafts and calendar events requires separate permission.
- **Verified status transitions** — Automatically updates application statuses (confirmed, interviewing, offer, closed) only when sender domain and rule checks pass; uncertain emails ask you first.
- **Recruiter grading and replies** — Northstar grades recruiter emails from A to F and prepares replies and follow-ups. With write access, approved drafts appear in **Gmail Drafts** for you to send.
- **Calendar interview detection & prep planning** — Detects upcoming interviews and proposes buffered study blocks on a dedicated Northstar calendar.

### Safety, Reliability & Observability
- **Durable Temporal workflows** use stale-claim sweeps, per-site pacing and recorded submission attempts. After a worker outage, recovery checks the latest approved package and skips replaced packages or applications where submission already started.
- **Unconfirmed submissions** keep their recorded Submit press. On Ashby, the app distinguishes a visible invalid field from a page with no clear receipt. Check for confirmation before retrying either case.
- **Pause controls** — From **Status**, pause sending, email status updates, notifications or polling by ATS. Changes take effect at the next step.
- **Browser notifications** use fixed messages for strong matches, waiting approvals and handoffs to keep sensitive details out of notification text.
- **Versioned prompts** — The shared LLM gateway uses versioned prompts with integrity checks and automated evaluations.

---

## Automation and privacy

| Control | What it does |
|---|---|
| **Your profile only** | Can approve eligible applications made from your own saved or previously approved details, even on a new form. A new account, terms acceptance, reworded resume or unreviewed draft falls outside this rule. Pause it from **Account → Sending without asking → Applications made only from your details** or **Status**. |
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
| [apps/extension/](apps/extension/) | Chrome Extension (MV3): single and bulk job saving, handoff form prefilling, Udemy course progress, automatic Claude Artifact updates and manual sync for other project pages |
| [packages/domain/](packages/domain/) | Pure domain logic: application state machine, approval policies, growth planner, interview prep, metrics |
| [packages/db/](packages/db/) | PostgreSQL schema, Drizzle migrations, row-locked transitions, and append-only write paths |
| [packages/sources/](packages/sources/) | ATS board polling, Common Crawl discovery, HN/RSS feeds, fit scoring, liveness checks, SSRF-safe `safeFetch` |
| [packages/profile/](packages/profile/) | Resume import, stories, citation-checked tailoring, answer bank, voice profile, Career DNA |
| [packages/pipeline/](packages/pipeline/) | Application package assembly and Approval Gate integration |
| [packages/gateways/](packages/gateways/) | Outbound boundary: Apply Gateway, browser form drivers, checking proxy, Gmail drafts, calendar prep, vault |
| [packages/inbox/](packages/inbox/) | Read-only Gmail & Calendar readers, mail-to-application linking, verification codes, interview detection |
| [packages/funnel/](packages/funnel/) | Funnel diagnostics, backfill reports, and one-shot CLI runners (`inbox`, `interviews`, `prep`, `drafts`) |
| [packages/llm/](packages/llm/) · [packages/prompts/](packages/prompts/) | Single LLM gateway and hash-locked, versioned prompt templates |
| [evals/](evals/) | Automated LLM evaluation suites replayed in CI |

</details>

---

## Getting started

### Run Northstar locally

`pnpm start` checks for an existing app listener first. It reports ready only after its own API,
web app and worker announce startup and the web app answers without a server error. A failed
launch stops only its own processes.

Use the [beta setup guide](docs/runbooks/beta.md#the-first-time) for the Windows and Ubuntu on WSL setup. Start Docker Desktop with WSL integration enabled and install nvm. From the repository root in Ubuntu, run

```bash
nvm install
corepack enable pnpm
pnpm install --frozen-lockfile
pnpm start
```

On first launch, Northstar creates local settings and credentials. Keep `.env` and `.env.app` private. Save the sign-in key when it appears. You can skip the Anthropic key initially. Resume extraction and model-assisted drafting require it.

Open the printed URL (normally `http://northstar.localhost:3100`), sign in and check the sending controls above. Follow **Activity → Setup & notifications → Get started** to add your resume, contact details, form answers and search preferences.

For the optional extension, run `pnpm --filter @northstar/extension build`. In `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, select `apps/extension/dist` and connect it with the extension key.

### Finding jobs on employer boards and feeds

In **Jobs**, choose **Show direct only** to see strong matches observed on employer
boards that Northstar hasn't also seen in configured feeds, Hacker News or matched
LinkedIn alerts. Other sites may still carry those jobs.

If your connected Gmail account receives **LinkedIn Job Alerts**, select
**Check now** on Jobs or Activity to search the past 30 days. Open **Jobs → Recent**
to see new listings appear in **Jobs found for you** during the scan. The scheduled
inbox check also imports up to 20 messages per pass.

A matched listing opens the company posting. If the email only contains a LinkedIn
ID, use **Add company link** or select **Save this job** in the extension while
viewing the job on LinkedIn. Northstar can read the visible **Apply on company
website** link on that click. It never crawls LinkedIn. See the
[operator guide](docs/runbooks/beta.md#linkedin-job-alerts) for setup and limits.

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
| [AGENTS.md](AGENTS.md) | Coding-agent guide, architecture layout, and command reference |

---

<div align="center">
  <sub>Built with care under the <a href="LICENSE">Apache-2.0 License</a>. Public repository — all screenshots and fixtures use 100% synthetic data.</sub>
</div>

Settings → Your resume and Status show whether LibreOffice can run locally. Uploading a resume
first checks Word files for comments, hidden text markers and document properties. Review the
flags before adding the file; PDFs and files that cannot be inspected are explicitly unchecked.
This is not a complete privacy audit. The approval preview reminds you to review the exact file.

**Use my file without tailoring** in **Settings → Your resume** keeps the PDF or Word attachment exactly as uploaded. The choice stays on across uploads until you turn it off. Northstar still reads the file to build your profile. If you use a text or Markdown resume, upload a PDF or DOCX before applying in this mode. An edited attachment already waiting for your approval stays pinned. Turn it down and prepare the application again to use the uploaded file.

When a work example fails a check, the background upload can keep the quoted words and leave out unsupported claims. If the quote itself fails, Northstar leaves that example out of the profile. It checks the remaining entries together against your file and reports how many entries lost details. Your uploaded PDF or DOCX still contains every line. A file needs readable text. For a scan, first save a searchable copy.

If a resume shows an address without a protocol and the reader adds one, Northstar can omit the unverified link from your profile and verify the rest again. It tells you how many link entries it skipped. Your original file stays intact. If an extraction fails verification or returns unusable data, the background import can make one additional model call under the same spending and pause controls. An empty extraction never replaces your profile.

Resume settings lists PDF (.pdf), Word (.docx), text (.txt) and Markdown (.md), up to 5 MB. Choose **Add** and keep using other pages. Northstar shows progress and links back to any file that needs review. Once the local API accepts the file, it can finish even if you reload the page. Keep Northstar running. The same tab checks the result after a reload for up to 30 minutes after processing ends. If the connection drops, **Check again** looks up the result without uploading another copy. If Northstar restarted or the result expired, check **Saved resume** before retrying. **Remove selection** clears only the picked file. **Remove saved resume** asks for confirmation and retires the active resume from future preparation; existing application attachments and history remain. Add a new upload to resume preparation.

Jobs offers **Mark same role** beside **Not the same job**, with links to both job and application records. On a matching posting, use **Link and skip** to keep both histories while preventing another application from being queued or restored while its match is active. Use **Not the same job** for a false match. Existing applications are unchanged. **Saved jobs** also shows recent incomplete sourced postings, names the missing fields and lets you fill them from the source posting.
