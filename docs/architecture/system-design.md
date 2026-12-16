# System Design

This page and its diagrams describe the local beta. The [original architecture sketch](system-architecture.svg) records an earlier proposal, including a realtime hub, webhook receivers and additional workflows. The [roadmap](../roadmap.md) separates longer-term goals from available features. For setup and recovery, see the [operator guide](../runbooks/beta.md).

## 1. Design in one paragraph

Northstar runs a Next.js web app, a local HTTP API and Temporal workers alongside PostgreSQL. The Chrome extension connects to the API for capture, assisted form filling and progress updates. The profile graph supplies evidence for generated text. Models propose content. Deterministic checks and the Approval Gate decide whether a package qualifies for a rule or needs review. A gateway checks authorization again before carrying out an action. Applications can be submitted, approved email replies become Gmail drafts, and approved interview preparation blocks go on a dedicated calendar. The user sends email in Gmail.

## 2. Layers & components

### Clients

| Component | Responsibility |
|---|---|
| [Web app](../../apps/web/) | Activity, Jobs, Applications, Review and Inbox are the primary views. Activity and Jobs show scan progress and offer manual checks. |
| [Browser extension](../../apps/extension/) | Capture postings, resolve employer links on Check now, fill supported fields for a handoff and sync course or project progress. The extension leaves submission to the user. |

### Edge

The [API](../../apps/api/) handles sign-in, sessions, extension keys and HTTP routes. The web server reads signed-in data with the session cookie. The [event feed](../../apps/web/app/live-feed.tsx) polls `/feed?after=` every three seconds and retains earlier results on a failed read. The [application feed](../../apps/web/app/activity-feed.tsx) refreshes separately. [Navigation alerts](../../apps/web/app/nav-status/route.ts) return flags and job IDs. Viewed job IDs stay in tab storage.

### Orchestration — Temporal (ADR-0001)

The worker uses the `pipeline` and `apply-browser` task queues. Activities perform I/O. The [workflow registry](../../apps/worker/src/workflows/index.ts) lists the exported workflows.

| Work | Workflows | Behavior |
|---|---|---|
| Discovery | `discoverySeedWorkflow`, `boardPollWorkflow`, `postingCheckWorkflow` | Discover sources, check due boards and recheck postings. **Jobs → Check now** respects the board schedule. |
| Preparation | `jobPipelineStarterWorkflow`, `jobPipelineWorkflow` | Start work on eligible jobs, prepare the resume and form data, then request a decision or surface missing details. |
| Submission | `submissionWorkflow`, `packageSignalRelayWorkflow` | Wait for the relevant approval or withdrawal, relay saved decisions and submit eligible packages through the Apply Gateway. |
| Recovery and notifications | `staleClaimSweepWorkflow`, `handoffNotifyWorkflow` | Reconcile stale claims and notify the user of work needing attention. |
| Google and interviews | `googleReadsWorkflow`, `googleWritesWorkflow`, `prepPlanWorkflow` | With the appropriate settings and grants, check for mail and interviews, plan prep and deliver approved drafts and calendar blocks. |

### Model work and shared services

- [Prompts](../../packages/prompts/prompts/) and the [LLM gateway](../../packages/llm/) define versioned model calls, structured outputs and spend accounting. See the [cost model](../cost-model.md) for the metered rates and optional embedding service.
- [Profile](../../packages/profile/) imports experience, checks citations, prepares resumes and computes Career DNA. [Sources](../../packages/sources/) handles discovery, normalization, matching and deduplication. [Pipeline](../../packages/pipeline/) assembles application packages.
- The [Approval Gate](../../packages/db/src/approval-write.ts) derives facts from storage and records decisions. [Domain policy code](../../packages/domain/src/approval.ts) evaluates saved rules and built-in rules. Approval and execution are separate steps.
- [Gateways](../../packages/gateways/src/) implement application submission, Google access, drafts, calendar writes, push and vault operations. The browser worker uses Playwright. Challenges and uncertain outcomes can require human review.

### Data

| Store | Responsibility |
|---|---|
| PostgreSQL with pgvector | Job, profile, application and approval records, domain events and optional job description embeddings. [Drizzle migrations](../../packages/db/migrations/) define the schema. |
| Local Temporal data volume | The Compose dev server persists workflow history in `temporal.db`. |
| Credential vault | Sealed tenant credentials with audited access. Stored Google grants for scheduled reads and writes are separate and optional. |
| Local configuration | `.env` and `.env.app` hold private machine settings. Keep them out of source control. |

### External systems

Configured features can contact public job boards, career sites, Anthropic, Google, push services and optionally OpenAI for job embeddings. The user can review pause controls under **Status → Pause or resume**. The [Google read decision](../adr/0040-stored-read-only-google-grant.md) and [write decision](../adr/0052-stored-google-write-grant-for-approved-drafts-and-prep-blocks.md) describe the separate grants.

## 3. Key flows

### 3.1 Job → submitted application (the core loop)

```mermaid
sequenceDiagram
    participant Jobs as Jobs and sources
    participant Worker as Pipeline worker
    participant Gate as Approval Gate
    participant User as Signed-in user
    participant Apply as Apply Gateway
    Jobs->>Worker: Eligible queued job
    Worker->>Gate: File package for this application round
    alt Eligible policy
        Gate->>Gate: Record policy decision
    else Needs review
        Gate-->>User: Show request in To approve
        User->>Gate: Review and decide
    end
    Gate-->>Worker: Relay current decision or withdrawal
    alt Effective approval after undo window
        Worker->>Apply: Recheck permission, limits and submission claim
        alt Site confirms submission
            Apply-->>Worker: Record receipt and submitted state
        else Challenge or unclear receipt
            Apply-->>User: Show next step and available evidence
        end
    else Declined, undone or withdrawn
        Worker-->>User: No send for this decision
    end
```

**Your profile only** is on by default for eligible packages based on the user's own stored or approved values. A new account, acceptance of terms or an unreviewed generated answer requires additional review. See [ADR-0050](../adr/0050-send-applications-built-only-from-pauls-own-details.md). Turning off that rule affects future decisions. **Sending applications** is the separate execution switch.

The [decision relay](../adr/0056-cyclic-decision-relay.md) cycles through settled outcomes. [Outage recovery](../adr/0057-pending-decision-recovery.md) can reach an older decision only for the latest package of an application still awaiting approval with no previous submission claim. A recorded Submit press without a receipt stays uncertain. [Ashby diagnostics](../adr/0059-ashby-post-click-diagnostics.md) distinguish an invalid control from a page without clear evidence. Neither result authorizes a repeat press.

### 3.2 Email → pipeline update → drafted reply

The inbox pass handles [LinkedIn job alerts](../adr/0063-linkedin-email-alerts.md)
separately. Authenticated alert cards provide company discovery hints and feed
evidence for matched employer postings. They bypass the classification, application
status and reply flow below.

A trusted **Check now** click also starts a [browser lookup](../adr/0068-linkedin-company-links.md).
The extension exchanges a session-bound scan ID and its own key for one unresolved
posting ID at a time, including previous imports in the 30-day window. It reads
the company link and [job details](../adr/0069-linkedin-job-details.md) from the
background response. The API can validate a saved link if the Apply action is absent.
In parallel, the API [checks saved postings](../adr/0070-linkedin-recovery.md)
against existing jobs, reads missing details from public employer postings and
retries missing grades locally. Scheduled Gmail checks never start these visits.
Jobs filters unresolved alerts before pagination and refreshes as links and details
arrive. A link alone cannot trigger scoring or an application.

```mermaid
sequenceDiagram
    participant Google as Gmail
    participant Inbox as Inbox processing
    participant Gate as Approval Gate
    participant Writer as Draft writer
    participant User as User
    Inbox->>Google: Read with consent
    Google-->>Inbox: Messages
    Inbox->>Inbox: Filter, classify and match
    alt Eligible status change
        Inbox->>Inbox: Record supported change
    else Needs confirmation
        Inbox-->>User: Show proposal for review
    end
    opt Reply needed
        Inbox->>Gate: File a reply draft
        Gate-->>Writer: Effective approval from user or rule
        Writer->>Google: Create draft with write permission
        User->>Google: Review and send in Gmail
    end
```

With scheduled reads enabled, the worker checks mail every 15 minutes and interviews hourly by default. Approved writes are checked every five minutes with a separate grant. Manual runs remain available. [ADR-0053](../adr/0053-fixed-text-queue-kinds-approved-by-default.md) describes the default rules for prep plans, fixed follow-ups and recruiter replies. The [mail gateway](../adr/0025-gmail-drafts-with-gmail-compose.md) has no email send operation.

### 3.3 Learning loops

The [Career DNA page](../../apps/web/app/career-dna/page.tsx) reads the report, role directions, overlooked strengths and ranked jobs independently. The radar compares evidence bands. A role percentage aggregates required skills across jobs. Each job column uses only that posting's matched and total must-haves. Missing data stays distinct from zero matches. The user can turn a suggestion into a growth track.

```mermaid
flowchart LR
    A[Resume and stories] --> R[Career DNA report]
    R --> B[Strength levels and history]
    R --> G[Evidence gaps]
    J[Job requirements] --> G
    J --> D[Role coverage and job chart]
    G --> U[User chooses a track]
    U --> W[Grow weekly plan]
    C[Check-ins and extension progress] --> W
```

## 4. Data model (core entities)

The diagram shows selected logical relationships. A single application may have multiple preparation rounds and each review applies to a particular package. See the [database package](../../packages/db/src/) for physical tables and constraints.

```mermaid
erDiagram
    CANDIDATE ||--o{ EXPERIENCE_ATOM : has
    CANDIDATE ||--o{ STORY : has
    CANDIDATE ||--o{ CAREER_DNA_REPORT : has
    CANDIDATE ||--o{ GROWTH_TRACK : plans
    GROWTH_TRACK ||--o{ CHECK_IN : records
    JOB ||--o{ FIT_SCORE : receives
    JOB ||--o{ APPLICATION : tracks
    APPLICATION ||--o{ PACKAGE : prepares
    PACKAGE ||--o{ APPROVAL_REQUEST : requires
    APPROVAL_REQUEST ||--o| APPROVAL_DECISION : receives
```

## 5. Trust boundaries & safety

1. Treat job postings, pages and email as untrusted inputs. Models reading these inputs have no tools that can submit, send or write to external accounts. Validate their output before use.
2. Keep pending decisions, effective approvals and actual submissions distinct. Opening an approval notification starts the review flow. It cannot record a decision by itself. See [ADR-0041](../adr/0041-approve-an-application-from-its-notification.md).
3. Keep ATS tenant passwords encrypted under the [vault rules](../requirements/15-accounts-and-verification.md). The [user reveal flow](../adr/0024-revealing-a-vault-password-to-paul.md) requires a fresh passkey assertion for one tenant. The app masks the password after 30 seconds. The proposed 1Password mirror remains deferred.
4. Use the [extension handoff](../adr/0029-extension-reads-a-handoffs-approved-package.md) for supported fields. Personal sign-in and human checks remain with the user.

## 6. Deployment

Run `pnpm start` from the repository root after the [first-time setup](../runbooks/beta.md#the-first-time). [Compose](../../docker-compose.yml) defines Postgres, Temporal, SeaweedFS and Grafana LGTM. The launcher starts the API, web app and worker locally. A hosted deployment and multi-tenant access remain separate product decisions.

## 7. Monorepo layout

See the [package map](../../README.md#architecture) for the four apps, ten workspace packages and evaluation suite. UI components live in [apps/web](../../apps/web/), browser adapters in [packages/gateways](../../packages/gateways/src/apply/) and workflow orchestration in [apps/worker](../../apps/worker/src/workflows/).
