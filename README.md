# Northstar — the agentic job search toolkit

> Working name. Rename freely (see `docs/open-questions.md` Q-01).

One system that **finds jobs, applies to them, runs your inbox, and keeps your public profiles sharp** — so the human spends their time on skills, interviews and relationships instead of form-filling.

## The one-line contract

> Applying is hands-free (≤ 1 click). Every agent action is visible. Nothing leaves my name without my approval unless I said it could. My skills grow on a schedule, not on leftover energy.

## Repo map

| Path | What lives there |
|---|---|
| [docs/00-vision.md](docs/00-vision.md) | Problem, success metrics, principles, scope by phase |
| [docs/requirements/](docs/requirements/) | Capability requirements with IDs, priorities and acceptance criteria |
| [docs/architecture/system-design.md](docs/architecture/system-design.md) | Components, data model, workflows, sequence diagrams |
| [docs/architecture/system-architecture.svg](docs/architecture/system-architecture.svg) | The one-picture view of the system |
| [docs/adr/](docs/adr/) | Architecture Decision Records — the *why* behind the design |
| [docs/differentiators.md](docs/differentiators.md) | Where we beat ApplyASAP & co. — up for discussion |
| [docs/open-questions.md](docs/open-questions.md) | Decisions the product owner still has to make |
| [docs/roadmap.md](docs/roadmap.md) | Phased delivery plan |
| [docs/cost-model.md](docs/cost-model.md) | Estimated monthly running cost and cost levers |
| [AGENTS.md](AGENTS.md) | Rules for any coding agent working in this repo |
| [CLAUDE.md](CLAUDE.md) | Claude Code notes (imports AGENTS.md) |
| [.claude/](.claude/) | Agent harness: settings, hooks (`bash .claude/hooks/test-hooks.sh`), reviewer subagents, `/ticket` `/verify` `/adr` skills, path rules |
| [specs/](specs/) | Ticket specs (`NS-NNN`) and templates |
| [apps/api/](apps/api/) | The local API the web app and extension talk to (127.0.0.1, Paul's sign-in and passkeys) |
| [apps/web/](apps/web/) | The web app, in an obsidian dark look with a three-tab dock: Activity, Applications and Account, and under More: To approve (the Queue), Jobs, Inbox, Interviews, Grow, Career DNA, Status |
| [apps/extension/](apps/extension/) | "Save to Northstar" Chrome extension: save a job page or every job on a list page, pre-fill a handed-off form or a form on a site you apply to yourself |
| [apps/worker/](apps/worker/) | The worker process: Temporal workflows (the job pipeline and its starter, the board poll, submission, the stale-claim sweep, the decision relay) and their pools |
| [packages/domain/](packages/domain/) | Pure rules: application states, approval policy, growth planner, interview prep, metrics |
| [packages/db/](packages/db/) | Postgres schema, migrations and the append-only write paths |
| [packages/llm/](packages/llm/) · [packages/prompts/](packages/prompts/) | The only LLM gateway, and versioned, hash-locked prompts |
| [packages/sources/](packages/sources/) | Adding jobs from links, board polling (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Workday), fit scores, posting liveness, fresh-job alerts |
| [packages/profile/](packages/profile/) | Resume import, stories, tailoring, audit, answers, replies, voice, Career DNA |
| [packages/inbox/](packages/inbox/) | Read-only Gmail and Calendar, mail linking, verification codes, interview detection |
| [packages/pipeline/](packages/pipeline/) | Assembling an application package for the Approval Gate |
| [packages/gateways/](packages/gateways/) | The only code that acts outward: Apply Gateway, browser form driver, Gmail drafts, approved prep blocks on a Northstar calendar (`funnel prep`), vault |
| [packages/funnel/](packages/funnel/) | The 9-month backfill and funnel report, and the one-shot calendar interview check (`funnel interviews`), job-mail check (`funnel inbox`), interview prep (`funnel prep`) and approved replies to Gmail drafts (`funnel drafts`) |
| [evals/](evals/) | Eval sets per LLM route, replayed in CI |

## Requirement index (user's numbered asks → docs)

| # | Ask | Requirement doc |
|---|---|---|
| 1 | Auto apply based on resume | [03-auto-apply](docs/requirements/03-auto-apply.md) |
| 2 | Human-sounding answers, reuse repeated answers | [03-auto-apply](docs/requirements/03-auto-apply.md), [04-answer-bank-and-voice](docs/requirements/04-answer-bank-and-voice.md) |
| 3 | Fix + tailor resume per role | [02-matching-and-tailoring](docs/requirements/02-matching-and-tailoring.md) |
| 4 | Draft replies to follow-ups (approval required) | [05-inbox-and-pipeline](docs/requirements/05-inbox-and-pipeline.md) |
| 5 | Paste any JD link → ingest → apply | [01-job-sourcing](docs/requirements/01-job-sourcing.md) |
| 6 | Email categorization → pipeline dashboard | [05-inbox-and-pipeline](docs/requirements/05-inbox-and-pipeline.md), [10-dashboard-and-observability](docs/requirements/10-dashboard-and-observability.md) |
| 7 | Short-answer drafting in my voice, saved for reuse | [04-answer-bank-and-voice](docs/requirements/04-answer-bank-and-voice.md) |
| 8 | Web-wide job sourcing (ApplyASAP-style) | [01-job-sourcing](docs/requirements/01-job-sourcing.md) |
| 9 | Cold email: find people + draft (approval required) | [06-outreach](docs/requirements/06-outreach.md) |
| 10 | Profile scanner: GitHub, LinkedIn, website | [07-profile-optimization](docs/requirements/07-profile-optimization.md) |
| 11 | Inbound recruiter email grading | [05-inbox-and-pipeline](docs/requirements/05-inbox-and-pipeline.md) |
| 12 | Calendar: interviews, reminders, scheduled prep | [08-interviews-and-calendar](docs/requirements/08-interviews-and-calendar.md) |
| 13 | Current profile grade | [07-profile-optimization](docs/requirements/07-profile-optimization.md) |
| 14 | Every possible profile for visibility | [07-profile-optimization](docs/requirements/07-profile-optimization.md) |
| 15 | Project / skill growth tracker with balancing | [09-growth-tracker](docs/requirements/09-growth-tracker.md) |
| — | "I know what's happening behind the scenes" | [10-dashboard-and-observability](docs/requirements/10-dashboard-and-observability.md) |
| — | Security, privacy, ToS, cost, reliability | [11-non-functional](docs/requirements/11-non-functional.md) |
| — | Easy, not-boring UI; approve mockups before build | [12-ui-ux](docs/requirements/12-ui-ux.md), [docs/design/](docs/design/) |
| — | "Why no offer after 9 months?" — funnel diagnosis | [13-search-diagnostics](docs/requirements/13-search-diagnostics.md) |
| — | No single fault crashes the system; observability for handoff | [14-resilience-and-observability](docs/requirements/14-resilience-and-observability.md) |
| — | Newly posted jobs first; preferences editable any time | [01-job-sourcing](docs/requirements/01-job-sourcing.md) (SRC-012…018) |
| — | Effortless account-wall sites (Workday) and email verification codes | [15-accounts-and-verification](docs/requirements/15-accounts-and-verification.md), ADR-0010 |
| — | Work tracking | GitHub Issues (`NS-NNN`), seeded from [docs/backlog.md](docs/backlog.md) |

## Status

Activity shows when watched boards and company discovery last ran, and whether either check is
paused or failed. **Check now** starts one guarded poll of watched boards that are due; a board
already being checked stays with the background worker. The panel reports when nothing was due
and refreshes new matches after a completed manual pass. Status shows the full loop details.
Activity and Jobs show strong matches first by fit score. A title, pay and location alone cannot
make a job a strong match: the scorer also needs a requirement backed by the current resume.
Jobs added by hand remain visible separately.

Phase 1 is being built ticket by ticket from the GitHub issues, mostly by agents working under
ADR-0016 (the autonomous lane, see [docs/adr/](docs/adr/)). The building blocks exist and are
tested on synthetic data. **Since NS-398 the background work is on from the first start**: checking
for new jobs, preparing applications, sending the ones you approve, and grading, replying to and
following up on job mail. Nothing goes out without an approval, yours or a rule's, and some
rules are on from the start: "Your profile only" sends an application whose every answer is already
in your profile (NS-407), and prep plans, follow-ups and recruiter replies have their own (NS-408);
pause any of them on Status or in Settings → "Send applications for me". To start slowly, pick "Observe and draft" in Settings → "What Northstar does for you", or pause
**Sending applications** on the Status page. The worker process exists
(`pnpm --filter @northstar/worker start`, NS-225), runs the stale-claim sweep and the relay that passes your approval decisions to waiting
submissions, and shows each pool
on the Status page (More → Status; a stopped pool reads "Not running"). With the job pipeline on (on by
default since NS-398; NS-280; turned off in Settings → "What Northstar does for you" since NS-319, else
`WORKER_JOB_PIPELINE=off`) it also runs the job pipeline every 10 minutes: ready jobs whose newest Fit
Score is in the queue band become queued applications (at most the page's daily limit, else `WORKER_QUEUE_DAILY_CAP`, a day,
default 25, never over 25), and each one's resume is tailored, its Greenhouse form read, its
package filed to your Queue (the **To approve** tab) and its submission run started, waiting for your approval (or one by
an approval policy you set). Your approved one-line summary can open the tailored resume when its
citations still match your current resume and it fits on one page, and Settings → "Your one-line
summary" offers it as your LinkedIn headline to copy (Northstar never changes LinkedIn). To add a job you found, paste
its link in "Add a job you found" on
the Jobs page (NS-323); a sign-in site or a company's own page asks for the job description
instead. You can also pick a job yourself: "Prepare an application" on the
Jobs page (NS-293) adds it for the pipeline's next run (on unless you turned it off), outside the daily limit. An application whose package you turned down can be sent back with "Prepare it again" on
its page in Applications; the new version always waits for your approval. A job that needs something from you (a missing setting, answer or
file) says so on its timeline. Save common short answers ahead of time in Settings → Your answers;
you can import a JSON draft there, review it, and save it to your own reusable answer bank.
After supplying a missing answer, use **Try again now** on the handoff or application page to
start its queued worker immediately. If the worker is unavailable, the regular sweep retries it.
With
answer drafts on too (Settings → "What Northstar does for you", or `WORKER_ANSWER_DRAFTS`; on by default since NS-398; NS-281, NS-319), a required question with no answer of yours
in the bank gets a drafted answer from your approved stories and resume lines, sent to your Queue
(about 10 a day); once you approve it, it is banked and the next package uses it. Off, nothing new is queued
or started; runs already started finish (stop them in Temporal's UI if you need to), and the
**Sending applications** switch (`auto_apply`) under **Pause or resume** on the Status page stops any submission at once. With "Check company job lists for new jobs" on
in Settings → "What Northstar does for you" (on by default since NS-398; NS-294, in the app since NS-351, else
`WORKER_BOARD_POLL`) the worker also checks your watched job boards for new jobs on their own
schedule, scores them and sends fresh-job alerts, so you don't need `jobs run` open in a terminal;
use one or the other (off, `jobs run` still works). Northstar also finds boards by itself (NS-317):
when a saved posting links a Greenhouse, Lever, Ashby, SmartRecruiters, Workable or Workday board,
it starts checking that board hourly (at most 10 new boards a day, never one it added that you removed); they
show in Companies to watch, where you can remove them, see how many there are, and stop or
start finding new ones (NS-330). Once a day the worker also finds boards through Common Crawl's
public index (NS-330, in the worker since NS-382; on unless you turn off "Find new companies
through a public web index" in Settings): it checks each new one once and adds up to 100 a day
that have jobs matching your titles and places. `pnpm --filter @northstar/sources jobs discover`
does the same once, with `DISCOVERY_SEED=on`. Boards Northstar found are checked after yours, at most 5 a minute, and keep
only the jobs that match you. Once you connect Gmail and Calendar in Settings (NS-320, a
read-only Google sign-in stored locked, its own OAuth client), the worker reads your inbox every 15
minutes and your calendar hourly; until then no mail is polled automatically. Its browser pool
is on by default too (since NS-398; Settings → "What Northstar does for you" → "Send applications you
approved" turns it off, no restart; it also needs `WORKER_CHROMIUM_PATH`, which `pnpm start` fills in when
a full Chromium is installed); while it is off, a submission waits in
Temporal's queue (it isn't dropped) and still needs your approval when the pool comes on. Interviews on your calendar are found when you run `pnpm --filter @northstar/funnel funnel
interviews` (Google consent each run, no stored token) and wait for you on the Interviews page;
once Gmail and Calendar are connected, the worker runs the same detection every hour. New job mail is linked to your applications and sorted when
you run `pnpm --filter @northstar/funnel funnel inbox` (Gmail consent each run, no stored token);
it shows on the Inbox page. In the same run, an email that changes where an application stands
moves it by itself when Northstar can prove who sent it and which application it is about (a
rejection or an offer only when its rules, not the model, sorted the email); any other such email
waits in the Inbox under "Did this email change anything?" for your yes or no (NS-321). Recruiter emails are graded A–F (nudged by what your regrades taught
it, at most two points) in the same run while grading is on (Settings → "What Northstar does
for you", or `RECRUITER_EXTRACT`; on by default since NS-398). With replies on (the same page, or
`RECRUITER_REPLIES`; on by default), the same run
also drafts a short reply to each graded recruiter email you haven't answered (interested,
asking for more, or a polite no; nothing for an F). A built-in rule approves up to 10 a day
(NS-408; pause it in Settings → "Send applications for me"), the rest wait in your Queue, and
nothing is sent: an approved reply only goes into your Gmail drafts.
With follow-ups on (the same page, or `FOLLOW_UP_NUDGES`; on by default), the same run also files a short follow-up (approved by a
built-in rule, up to 10 a day, else waiting in your Queue) for each application that has gone quiet (7 days after applying, 5 in interviews, when the
company's newest email left the next move to them); nothing is sent.
Replies you approve in the Queue go into your Gmail drafts when you run
`pnpm --filter @northstar/funnel funnel drafts` (Google consent for Gmail drafts only, each run,
no stored token); it never sends, so you read and send each one from Gmail yourself.
Prep for the interviews you confirmed is planned and sent to
your Queue when you run `pnpm --filter @northstar/funnel funnel prep`, or, since NS-355 with
`WORKER_PREP_PLAN=on`, by the worker on its own every hour (no Google consent: it plans around
what Northstar already knows, not your own calendar); a `funnel prep` run adds the plans
you approved to a Northstar calendar it creates (Google consent for that calendar only, each run,
no stored token). The plan's blocks print in your terminal on the run that files it, and "Show the
plan" on its Queue card lists them before you approve. It plans
around your other interviews and their prep, and with `funnel prep --busy-from-calendar` around
the other meetings on your calendar too (a second, read-only Google consent that run; an
all-day event such as a day off counts as busy for that whole day). Each prep block keeps 15
minutes clear of anything else on your calendar (`PREP_BUFFER_MINUTES`). `pnpm start` makes a VAPID key pair the first
time (no account anywhere); once you turn on notifications from Today, the worker
pushes each new "Finish it yourself" item, each request newly waiting in your Queue (filed in the last day; up to five
alone at a time, then one "N more waiting" notification), and each fresh-job alert from the last
hour (never one held for quiet hours), to your browsers once, in fixed words with no link, company
or job title; tapping it opens Today, or the Queue with that request marked. A notification never
approves anything. The **Notifications** switch (`push`) on the Status page stops it. Besides company boards, `jobs watch add` can now
watch the monthly Hacker News "Who is hiring?" thread (read through HN's public API while `jobs
run` polls; a post that doesn't follow HN's `Company | Role | Place` first line is saved as a draft
for you to fill in), and any RSS, Atom or JSON Feed of job postings (`--feed`; an item whose title
isn't "Role at Company" or "Company: Role" is saved as a draft). With "Spot the same job posted
twice" on (Settings → "What Northstar does for you", or `JOB_EMBEDDINGS`; on by default, but nothing is sent
until its threshold, "How alike two jobs must be", is measured), each `jobs` scoring pass, and since NS-355
the worker's company checks when it has an OpenAI key, also sends changed
jobs' titles, companies and requirements to OpenAI for embeddings and lists pairs that look like
the same role in `jobs dupes`; nothing is merged. You can add your resume in the app, under
Settings → Your resume (a PDF, Word or text file up to 5 MB, read the same way as
`profile import-resume`). What each package does today is listed
under "Layout" in [AGENTS.md](AGENTS.md).

## Getting started (local)

Follow **[docs/runbooks/beta.md](docs/runbooks/beta.md)**: install Docker Desktop and Node, then
`pnpm start`, which sets itself up the first time (settings files, keys, database login, and a
question for your Claude key), open the link it prints, sign in, and follow **Get started** on
Activity: your resume, contact details and address, two form questions and the jobs you want.
Everything else starts on.

To work on the code:

```bash
nvm use && corepack enable pnpm            # Node 24, pnpm from package.json
pnpm install --frozen-lockfile
pnpm turbo run lint typecheck test build   # what CI runs
pnpm check                                 # the same checks, two at a time (fits a laptop)
```

Every command, and who may run it, is in [AGENTS.md](AGENTS.md)'s Commands table.
