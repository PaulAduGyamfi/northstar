# NS-514: Job-data provider client with an endpoint allowlist, caps and switches

Status: done
Requirements: SRC-001, SRC-012, RES-002, RES-005, RES-009 (by analogy: request caps)
Rules that apply: ADR-0003, ADR-0007, `docs/job-data-apis-terms.md`, `.claude/rules/gateways.md`
(job sources), `.claude/rules/web.md` (no job sources on screen)

## Why
Workstream 3 of the SaaS plan (#1257) adds a paid job-data provider's career-site postings. This
part builds the client and its controls only, with no key and no caller yet, so the terms'
conditions are code before any request can go out.

## Behavior
- `packages/sources/src/jobdata/`:
  - `endpoints.ts`: the provider's host (`data.fantastic.jobs`, https, `/v1`) and an allowlist of
    the career-site endpoints only: `active-ats`, `expired-ats`, `modified-ats`. Any other path,
    `active-jb` and `expired-jb` in particular (LinkedIn, Wellfound, Y Combinator), is refused with
    `EndpointNotAllowed` before any port is called. Query keys and values are allowlisted per
    endpoint too; `description_format` may only be `text` (terms §8.2–8.3).
  - `postings.ts`: Zod schemas for the documented answers (a JSON array of jobs, or of ids for
    `expired-ats`) and a normalized `JobDataPosting` (id, title, company, https url, dates, places,
    remote, plain-text description). Only these fields leave the parser: never the raw payload,
    never an `ai_*` field (terms §1.4: "may contain inaccuracies"), never `org_*` or hiring-manager
    fields. A job whose `source_type` isn't `ats`, whose url isn't https or is on a prohibited site
    (`termsFor`) is dropped and counted.
  - `config.ts`: `loadJobDataConfig` reads the typed settings: `JOB_DATA` (`on`/`off`, unset off;
    anything else is refused by name), `JOB_DATA_API_KEY` (placeholder or empty reads as none),
    `JOB_DATA_DAILY_REQUESTS` and `JOB_DATA_MONTHLY_REQUESTS` (whole numbers; defaults 4 and 90,
    within the free trial's 100 requests).
  - `client.ts`: `requestJobData(ports, endpoint, query)`. Order: allowlist, setting on, key set,
    the `source:jobdata` kill switch, the day's and month's caps, the `source:jobdata` breaker,
    then the request is counted and sent: https to the fixed host only, the key in the
    `Authorization` header, no redirects followed, 65 s (the provider allows 60 s, plus 5 s for the body), at most `JOB_DATA_MAX_BYTES`. No answer,
    429 and 5xx count against the breaker; any other answer is the provider answering. One
    `source.job_data` span: endpoint, status, counts, never the key, a query value or a posting.
- `packages/db/src/job-data-request-write.ts`: `recordJobDataRequest` (one
  `source.job_data_requested` event by `system`, the endpoint only) and `countJobDataRequests`
  (today's and this month's, UTC). No table, no migration.
- `.env.example`'s Apps part names the four settings with placeholders.

## Acceptance criteria
- [x] `active-jb` (and any path off the list) is refused before any port runs, with a test.
- [x] Off, no key, a paused switch, a reached cap and an open breaker each send nothing.
- [x] A request carries the key only in its header, to the fixed host, with redirects refused.
- [x] Parsed postings hold only the normalized fields; job-board and non-https items are dropped.
- [x] 429, 5xx and no answer count against the breaker; a 401 doesn't.
- [x] Tests run offline on synthetic answers shaped like the documented schema.
- [x] No visible text names the provider (`no-sources.test.ts` unchanged and passing).

## Failure modes
Provider down or slow: the breaker opens and calls are held back. Garbage: the array is refused
whole (`invalid_answer`), or one bad item is dropped. Over a cap: held back until the next UTC
day or month.

## Observability
`source.job_data` span; `source.job_data_requested` events (endpoint only).

## Out of scope
A caller (the worker loop), storing postings, the expired-id sweep, hiding a posting on a §9.8
notice, the app's settings page. Nothing feeds `boardsIn` or the watchlist (§9.7). The caller
that comes later must fetch a posting's link only through `safeFetch` (never trusted because the
provider sent it), put its description inside `untrustedBlock` before any model reads it, and
run as one loop so the count-then-record cap check can't be passed twice at once.

## Open questions
None.
