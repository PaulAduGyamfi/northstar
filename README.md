<div align="center">

# Northstar

### The local-first, glass-box agentic job search platform

**Find roles minutes after they go live. Tailor resumes grounded in your real work. Review and approve in one click. Track every application, inbox reply, interview, and skill milestone — all from one workspace you own.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-6366f1.svg)](LICENSE)
[![Node 24](https://img.shields.io/badge/Node-24-38bdf8.svg)](.nvmrc)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-818cf8.svg)](tsconfig.base.json)
[![Local-First](https://img.shields.io/badge/Architecture-Local--First-34d399.svg)](docs/architecture/system-design.md)

[Why Northstar](#why-northstar) · [Product Tour](#product-tour) · [Key Features](#key-features) · [How It Compares](#northstar-vs-typical-auto-apply-tools) · [Architecture](#architecture) · [Getting Started](#getting-started)

<br />

<img src="docs/screenshots/activity.png" alt="Northstar Activity Command Center showing KPI cards, Up Next approvals, board scan status, and freshly matched jobs" width="100%" />

</div>

---

## Why Northstar?

A strong engineer's job search gets hijacked by low-leverage busywork: refreshing career pages, re-typing the same screening answers, tweaking resumes, sorting recruiter emails, and wondering why applications disappear into a void. That grind steals hours from the only things that actually land offers — **interview prep, portfolio projects, and skill growth**.

Existing auto-apply services try to fix this with *volume* — opaque black boxes that blast generic applications under your name, hallucinate skills you don't have, lock your data on their servers, and leave you blind the moment a submission hits a wall.

**Northstar flips the model:**

> **The Northstar Contract**
> Applying is hands-free (≤ 1 click). Every agent action is visible in plain English. Nothing leaves your name without your approval — or an explicit rule you set, with a 2-minute undo window. Your skills grow on a schedule, not on leftover energy.

- **Be a first-hour applicant** — Polls company ATS boards directly (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Workday), Hacker News "Who is hiring?", RSS/Atom/JSON feeds, and Common Crawl discovery so strong matches surface within minutes of posting.
- **Glass box, never a black box** — See every fit score breakdown, every resume citation, every live submission step, and the exact reason whenever an application pauses or needs you.
- **Truth-anchored generation** — Every tailored resume bullet and drafted short answer is cited back to your real stored experience and stories. Uncited claims are blocked.
- **You hold the trust dial** — Start in supervised mode where every application, answer, and email draft waits in your Approval Queue. As trust grows, turn on narrow rules (e.g., auto-send profile-only matches above your fit threshold) and pause anything in one click.
- **100% local-first & privacy-first** — Runs on `127.0.0.1` with your own Postgres, Temporal workflows, and API keys. Your resume, inbox, credentials, and career history never sit on someone else's SaaS server.
- **Closes the loop on skill growth** — Tracks your weekly focus tracks, automatically syncs Udemy course progress (unlocking completed section skills straight into job matching), and tracks live progress on Claude Artifacts and AI projects by link.

---

## Product Tour

### 1. Activity Command Center

Start every day with clarity instead of 40 browser tabs. The command center surfaces your four live momentum metrics (**Strong matches**, **In queue**, **Sent**, **Needs you**), highlights the single most important **Up Next** action, shows live board-scan freshness, and streams newly matched roles with company logos and real-time results.

<img src="docs/screenshots/activity.png" alt="Northstar Activity Dashboard" width="100%" />

---

### 2. First-Hour Job Discovery & Transparent Fit Scoring

Every role discovered from your watched boards, automatic ATS discovery, or the **Save to Northstar** Chrome extension is scored against your resume and search preferences. Expand **Why this match** to inspect exact title, pay, location, and must-have requirement coverage before preparing an application — or paste any job URL directly.

<img src="docs/screenshots/jobs.png" alt="Northstar Jobs feed with company logos and fit score breakdowns" width="100%" />

---

### 3. One-Click Glass-Box Approval Queue

Nothing goes out silently. Every tailored application package, new short-answer draft, recruiter reply, and interview prep plan lands in **Waiting for your OK**. Inspect the exact tailored resume and answers, see which host receives your details, and approve or decline with single-key shortcuts (`A` / `N` / `U`) and a 2-minute undo grace window.

<img src="docs/screenshots/approvals.png" alt="Northstar Approval Queue with Show resume, Show answers, and one-click Approve" width="100%" />

---

### 4. Live Application Pipeline & Specific Blocker Visibility

Inline form answers show approval only from a saved decision. The answer stays marked as waiting
for its two-minute undo window before Northstar can use it; refreshing checks the stored state.

Never guess why an application hasn't gone out. The **Live** orbital radar shows what Northstar is actively filling right now alongside anything waiting on you. Every paused, held, or handed-off application names its exact reason in plain English — whether a form needs a human CAPTCHA check, Claude reworded your resume for review, or a site is cooling down — with one-click recovery and Chrome extension pre-fill.

<img src="docs/screenshots/pipeline.png" alt="Northstar Live Applications view with orbital status radar and specific blocker visibility" width="100%" />

---

### 5. Automated Skill & Project Growth

Removed Grow project links stay removed when the browser sends another progress update.
Use Add in Grow to bring a removed link back. Past check-ins remain in the history.

Job searches stall when applications eat all your study time. **Grow** plans a balanced weekly schedule around your active tracks and removes manual busywork:
- **AI Projects & Claude Artifacts** — Paste any Claude Artifact, v0, Bolt, Lovable, Replit, or GitHub link. Northstar and the Chrome extension automatically sync the live project title and checklist progress (`9 of 12 items · 75%`) — read-only, no manual fudging.
- **Udemy Course Sync & Skill Unlocking** — Watch courses normally in Chrome. Northstar tracks lectures watched and watch time, extracts newly learned skills as you finish sections, and lets you add them straight to your profile for better job matching.

<img src="docs/screenshots/grow.png" alt="Northstar Grow hub with auto-synced Claude Artifact projects and Udemy unlocked skills" width="100%" />

---

## Key Features

### Job Sourcing & Intelligence
- **Direct ATS polling** across Greenhouse, Lever, Ashby, SmartRecruiters, Workable, and Workday on per-board schedules.
- **Autonomous company discovery** from saved postings and Common Crawl's public web index, plus Hacker News "Who is hiring?" and RSS/Atom/JSON feeds.
- **Save to Northstar Chrome Extension** — Save any single job posting or bulk-save an entire job list page in one click.
- **Duplicate detection** — Embedding-assisted duplicate alerts flag the same role reposted across sources without silently merging data.
- **Company logos & clean descriptions** — Session-proxied company marks and structured job descriptions built for fast scanning.

### Tailoring, Answer Bank & Assisted Apply
- **Truth-anchored resume tailoring** — Builds a clean, single-page tailored PDF per role grounded strictly in your stored resume and stories.
- **Reusable Answer Bank in your voice** — Drafts screening answers from your real stories; once you edit or approve an answer, Northstar remembers it and reuses it across future applications.
- **Multi-ATS & general-form submission** — Deterministic ATS adapters plus a hardened general form filler isolated behind a local checking proxy (public-IP-only DNS verification, WebRTC leak guard, per-host circuit breakers).
- **Approval backlog recovery** — Background delivery cycles through waiting decisions so older applications can keep moving even when many newer decisions have already finished.
- **Immediate retry** — After supplying missing details, use **Try again now**. A completed attempt can restart that day, and repeated clicks share the active attempt. Northstar checks that the pipeline pool is running before reporting immediate work.
- **Respectful human handoff** — When a site asks for a CAPTCHA, human check, or manual login, Northstar stops immediately, notifies you, and lets the Chrome extension pre-fill your approved answers with one click.

### Inbox, Recruiter Concierge & Interviews
- **Read-only Gmail & Calendar integration** — Links emails to applications via address tags, threads, and verified sender domains.
- **Verified status transitions** — Automatically updates application statuses (confirmed, interviewing, offer, closed) only when sender domain and rule checks pass; uncertain emails ask you first.
- **Recruiter email grading (A–F) & reply drafts** — Grades inbound recruiter notes, learns from your regrades, and prepares short replies and follow-up nudges directly into **Gmail Drafts** (Northstar never sends an email directly).
- **Calendar interview detection & prep planning** — Detects upcoming interviews and proposes buffered study blocks on a dedicated Northstar calendar.

### Safety, Reliability & Observability
- **Durable Temporal workflows** — Surviving restarts with stale-claim sweeps, per-site pacing, and zero duplicate submissions.
- **Instant kill switches** — Pause application sending, email status moves, notifications, or individual job sites from the **Status** page at any time.
- **Zero-secret web push notifications** — Browser notifications alert you to fresh strong matches, waiting approvals, and handoffs using fixed copy with no sensitive data in payloads.
- **Versioned prompts & CI evals** — Every LLM route runs through a single gateway with hash-locked prompts and automated evaluation suites.

---

## Northstar vs. Typical Auto-Apply Tools

| Capability | Typical Auto-Apply SaaS | Northstar |
|---|---|---|
| **Speed to new postings** | Unstated / batch scraping | **First-hour polling** directly against company ATS boards |
| **Transparency** | Black box ("applied" or silent fail) | **Glass box**: fit breakdown, live step progress, exact blocker reasons |
| **Resume & answer truthfulness** | Generic or hallucinated claims | **Truth-anchored**: cited to your real experience & stories |
| **Control over what sends** | All-or-nothing blasts | **Trust Dial**: 1-click approval queue, granular rules, 2-min undo, kill switches |
| **Privacy & data ownership** | Cloud SaaS holding your resume & inbox | **100% local-first** (`127.0.0.1`), your Postgres, your API keys |
| **Inbox & interview loop** | Rarely connected | **Gmail triage, A–F recruiter grading, Gmail draft replies, calendar prep** |
| **Skill & portfolio growth** | None | **Weekly planner + auto-synced Udemy courses & Claude Artifact projects** |
| **Anti-bot / CAPTCHA posture** | Brittle bypass hacks | **Plays by the rules**: clean handoff + Chrome extension pre-fill |

---

## Architecture

Northstar is a strict TypeScript monorepo backed by **PostgreSQL** (append-only domain events & state), **Temporal** (durable background workflows), **Next.js 16** (Obsidian Glass web app), **Playwright** (sandboxed browser submission behind a checking proxy), and a **Manifest V3 Chrome Extension**.

<p align="center">
  <img src="docs/architecture/system-architecture.svg" alt="Northstar System Architecture Diagram" width="100%" />
</p>

<details>
<summary><strong>Monorepo package map (apps &amp; packages)</strong></summary>

| Path | Responsibility |
|---|---|
| [apps/web/](apps/web/) | Next.js web workspace (Activity, Jobs, To Approve, Applications, Inbox, Interviews, Grow, Career DNA, Status, Settings) |
| [apps/api/](apps/api/) | Local HTTP API (`127.0.0.1`), passkey/session auth, extension key auth, logo proxy, and safe link fetching |
| [apps/worker/](apps/worker/) | Temporal worker running board polls, discovery, job pipeline, submissions, decision relay, inbox/calendar sync, and sweeps |
| [apps/extension/](apps/extension/) | Chrome Extension (MV3): 1-click job saver, handoff form pre-filler, Udemy course & skill sync, Claude Artifact/AI project auto-sync |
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

Follow the full setup guide in **[docs/runbooks/beta.md](docs/runbooks/beta.md)**, or jump right in:

1. **Prerequisites**: Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and **Node 24** (`nvm use && corepack enable pnpm`).
2. **Install & launch**:
   ```bash
   pnpm install --frozen-lockfile
   pnpm start
   ```
   First run automatically initializes local Postgres, Temporal, VAPID push keys, and database credentials, and prompts for your Anthropic API key.
3. **Complete onboarding in the app**: Open the local URL printed by `pnpm start`, sign in, and follow **Get started** on Activity (upload your resume, add contact details, set your target roles/locations, and pick your operating mode — choose **"Observe and draft"** if you want everything supervised from day one).
4. **Optional — Load the Chrome Extension**:
   ```bash
   pnpm --filter @northstar/extension build
   ```
   Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `apps/extension/dist`. Connect it with your local extension key to unlock 1-click job saving, form pre-fill, Udemy course sync, and Claude Artifact auto-sync.

### Finding jobs on employer boards and feeds

In **Jobs**, choose **Show direct only** to see strong matches observed on employer
boards that Northstar has never seen in your feeds or Hacker News. The filter starts
collecting evidence on the first poll after migration 0170. It cannot establish whether
LinkedIn or Indeed carry a job. Those sites remain manual capture only.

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
pnpm turbo run lint typecheck test build   # Full CI suite
pnpm check                                 # Laptop-friendly concurrency (2 at a time)
```

---

## Documentation

| Document | What's inside |
|---|---|
| [docs/00-vision.md](docs/00-vision.md) | Vision, success criteria, and core product principles |
| [docs/differentiators.md](docs/differentiators.md) | Product differentiators and strategic moat |
| [docs/requirements/](docs/requirements/) | Numbered capability requirements (`SRC-*`, `MAT-*`, `APPLY-*`, `INB-*`, `GRW-*`, `UX-*`, `RES-*`) |
| [docs/architecture/system-design.md](docs/architecture/system-design.md) | End-to-end architecture, workflows, data model, and sequence diagrams |
| [docs/adr/](docs/adr/) | Architecture Decision Records explaining every lasting technical trade-off |
| [docs/runbooks/beta.md](docs/runbooks/beta.md) | Day-to-day operator runbook, first-time setup, and troubleshooting |
| [docs/cost-model.md](docs/cost-model.md) | Estimated monthly API & infrastructure running cost |
| [docs/roadmap.md](docs/roadmap.md) | Phased delivery roadmap |
| [AGENTS.md](AGENTS.md) | Coding-agent guide, architecture layout, and command reference |

---

<div align="center">
  <sub>Built with care under the <a href="LICENSE">Apache-2.0 License</a>. Public repository — all screenshots and fixtures use 100% synthetic data.</sub>
</div>

Ashby submission diagnostics distinguish a visible invalid answer from an uncertain page after
Submit. Both preserve the existing protection against duplicate submissions. Browser regressions
exercise preparation, approval, resume attachment, delayed receipts and repeated workflow calls
using synthetic data only.

Saved approvals for the latest package are still relayed after a long worker outage when the
application is waiting and no submission has ever started. Older replaced packages and prior
submission attempts do not receive this recovery path.
