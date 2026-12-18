import { APPLICATION_STATUSES } from "@northstar/domain";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Only the tables the state machine and the event log need (NS-105). Every other entity in
// system-design §4 arrives with its own ticket.

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// Single tenant today, but every row still names its candidate (Q-02, .claude/rules/db.md).
export const candidate = pgTable("candidate", {
  id: id(),
  displayName: text("display_name").notNull(),
  createdAt: createdAt(),
});

export const company = pgTable(
  "company",
  {
    id: id(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  // Target of the composite foreign key below: a job can only point at its own candidate's company.
  (t) => [unique("company_id_candidate_unique").on(t.id, t.candidateId)],
);

// The ATSs Northstar reads job postings from (NS-114). A constant, so sql.raw builds no SQL from
// input.
export const ATS_KINDS = [
  "greenhouse",
  "lever",
  "ashby",
  "workday",
  "smartrecruiters",
  "workable",
] as const;
const atsList = sql.raw(ATS_KINDS.map((a) => `'${a}'`).join(", "));

// Paid job-data providers whose postings are stored (NS-515). Only the career-site endpoints are
// read (NS-514); a new provider needs a migration widening the CHECK.
export const JOB_PROVIDERS = ["fantastic_jobs"] as const;
export type JobProvider = (typeof JOB_PROVIDERS)[number];
const providerList = sql.raw(JOB_PROVIDERS.map((p) => `'${p}'`).join(", "));
// A provider's posting id: the CHECK below and storeProviderPosting's own check read this one
// pattern (a constant, so sql.raw is safe), so a bad id is refused before the database throws.
export const PROVIDER_POSTING_ID = /^[A-Za-z0-9._:-]{1,200}$/;
const providerPostingIdPattern = sql.raw(`'${PROVIDER_POSTING_ID.source}'`);

// What a watch can poll (NS-282): an ATS board, or a permissive feed. `hn_hiring` is the monthly
// Hacker News "Who is hiring?" thread; `feed` is an RSS, Atom or JSON Feed Paul names by its URL
// (slice 2). A feed's jobs have no ATS, so `job.ats` keeps ATS_KINDS.
export const WATCH_KINDS = [...ATS_KINDS, "hn_hiring", "feed"] as const;
const watchKindList = sql.raw(WATCH_KINDS.map((a) => `'${a}'`).join(", "));

export const job = pgTable(
  "job",
  {
    id: id(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    // Nullable for a draft (NS-114): extraction may not find them; a check requires both once ready.
    companyId: uuid("company_id"),
    title: text("title"),
    // The canonical URL of the first source (tracking parameters removed).
    url: text("url").notNull(),
    createdAt: createdAt(),
    // NS-114 (SRC-001, SRC-009). A draft lists the fields extraction couldn't find.
    status: text("status").notNull().default("ready"),
    missingFields: text("missing_fields").array().notNull().default(sql`'{}'::text[]`),
    location: text("location"),
    remote: text("remote"),
    salaryMin: integer("salary_min"),
    salaryMax: integer("salary_max"),
    salaryCurrency: text("salary_currency"),
    salaryPeriod: text("salary_period"),
    seniority: text("seniority"),
    requirements: text("requirements").array().notNull().default(sql`'{}'::text[]`),
    niceToHaves: text("nice_to_haves").array().notNull().default(sql`'{}'::text[]`),
    applyUrl: text("apply_url"),
    ats: text("ats"),
    // The posting's public description (not personal data); used for dedupe and later scoring.
    description: text("description"),
    // When the source says it was posted, and when Northstar first saw it (freshness, SRC-009).
    backlog: boolean("backlog").notNull().default(false),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("job_id_candidate_unique").on(t.id, t.candidateId),
    foreignKey({
      name: "job_company_same_candidate_fk",
      columns: [t.companyId, t.candidateId],
      foreignColumns: [company.id, company.candidateId],
    }),
    check("job_status_valid", sql`${t.status} in ('draft', 'ready')`),
    // A ready job always has a title and a company; only a draft may lack them.
    check(
      "job_ready_complete",
      sql`${t.status} <> 'ready' or (${t.companyId} is not null and ${t.title} is not null and length(trim(${t.title})) > 0)`,
    ),
    check(
      "job_remote_valid",
      sql`${t.remote} is null or ${t.remote} in ('onsite', 'hybrid', 'remote')`,
    ),
    check(
      "job_salary_order",
      sql`${t.salaryMin} is null or ${t.salaryMax} is null or ${t.salaryMin} <= ${t.salaryMax}`,
    ),
    check(
      "job_salary_period_valid",
      sql`${t.salaryPeriod} is null or ${t.salaryPeriod} in ('year', 'month', 'hour')`,
    ),
    check("job_ats_valid", sql`${t.ats} is null or ${t.ats} in (${atsList})`),
    // Shown as a link later: http(s) only, never javascript: or data:.
    check("job_url_http", sql`${t.url} ~ '^https?://'`),
    check("job_apply_url_http", sql`${t.applyUrl} is null or ${t.applyUrl} ~ '^https?://'`),
  ],
);

// Every place a job was seen (SRC-006): the same role from two sources is one job with two rows
// here. Adding the same URL twice changes nothing (unique on the canonical URL).
export const jobSource = pgTable(
  "job_source",
  {
    id: id(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    jobId: uuid("job_id").notNull(),
    url: text("url").notNull(),
    // How the job's fields were read from this source.
    method: text("method").notNull(),
    ats: text("ats"),
    // The ATS's own id for the posting, the most reliable duplicate key.
    atsPostingId: text("ats_posting_id"),
    // When this source was read (for a provider's posting, when the provider's answer was read).
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    // A job-data provider's posting (NS-515): which provider and its own posting id, both or
    // neither, so a takedown notice naming that id finds this job (the terms' §9.8).
    provider: text("provider"),
    providerPostingId: text("provider_posting_id"),
  },
  (t) => [
    foreignKey({
      name: "job_source_job_same_candidate_fk",
      columns: [t.jobId, t.candidateId],
      foreignColumns: [job.id, job.candidateId],
    }),
    // One source per candidate and URL within each kind (NS-528): an employer source (a board, a
    // page, Paul's link) and a job-data provider's source may share a URL, so a board poll can add
    // its own source to a job the provider gave first.
    uniqueIndex("job_source_url_unique")
      .on(t.candidateId, t.url)
      .where(sql`${t.method} <> 'provider'`),
    uniqueIndex("job_source_provider_url_unique")
      .on(t.candidateId, t.url)
      .where(sql`${t.method} = 'provider'`),
    uniqueIndex("job_source_ats_posting_unique")
      .on(t.candidateId, t.ats, t.atsPostingId)
      .where(sql`${t.atsPostingId} is not null`),
    uniqueIndex("job_source_provider_posting_unique")
      .on(t.candidateId, t.provider, t.providerPostingId)
      .where(sql`${t.providerPostingId} is not null`),
    check(
      "job_source_method_valid",
      sql`${t.method} in ('ats_api', 'jsonld', 'model', 'text', 'provider')`,
    ),
    // A provider's source carries its posting id, and only a provider's source does.
    check(
      "job_source_provider_pair",
      sql`(${t.provider} is null) = (${t.providerPostingId} is null) and (${t.provider} is null) = (${t.method} <> 'provider')`,
    ),
    check(
      "job_source_provider_valid",
      sql`${t.provider} is null or ${t.provider} in (${providerList})`,
    ),
    check(
      "job_source_provider_posting_shape",
      sql`${t.providerPostingId} is null or ${t.providerPostingId} ~ ${providerPostingIdPattern}`,
    ),
    check("job_source_ats_valid", sql`${t.ats} is null or ${t.ats} in (${atsList})`),
    check("job_source_url_http", sql`${t.url} ~ '^https?://'`),
  ],
);

// The status list is a constant from @northstar/domain, so sql.raw builds no SQL from input.
const statusList = sql.raw(APPLICATION_STATUSES.map((s) => `'${s}'`).join(", "));

export const application = pgTable(
  "application",
  {
    id: id(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    jobId: uuid("job_id").notNull(),
    status: text("status").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The database refuses a status the state machine doesn't know, not only TypeScript.
    check("application_status_valid", sql`${t.status} in (${statusList})`),
    // One application per job (the base of APPLY-009: never apply to the same job twice).
    unique("application_one_per_job").on(t.candidateId, t.jobId),
    // Target of same-candidate foreign keys (the answer bank's uses, GH-59).
    unique("application_id_candidate_unique").on(t.id, t.candidateId),
    foreignKey({
      name: "application_job_same_candidate_fk",
      columns: [t.jobId, t.candidateId],
      foreignColumns: [job.id, job.candidateId],
    }),
  ],
);

// The append-only event log (ADR-0012). A trigger in a custom migration rejects UPDATE and DELETE.
export const domainEvent = pgTable(
  "domain_event",
  {
    id: uuid("id").primaryKey(),
    // Readers keep a cursor on this ever-increasing number instead of flagging rows.
    position: bigint("position", { mode: "bigint" }).notNull().generatedAlwaysAsIdentity(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    aggregate: text("aggregate").notNull(),
    type: text("type").notNull(),
    actor: text("actor").notNull(),
    reason: text("reason").notNull(),
    inputsSummary: text("inputs_summary").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    links: jsonb("links").$type<{ rel: string; href: string }[]>().notNull(),
    traceId: text("trace_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    // A retry with the same key can never write a second event (RES-006).
    unique("domain_event_idempotency_unique").on(t.candidateId, t.idempotencyKey),
    unique("domain_event_position_unique").on(t.position),
    check(
      "domain_event_trace_id_format",
      sql`${t.traceId} is null or ${t.traceId} ~ '^[0-9a-f]{32}$'`,
    ),
  ],
);

// The company job boards Paul watches (NS-115, SRC-003). Scheduling state lives here (ADR-0015):
// any process can run a poll pass, and restarting loses nothing.
export const WATCH_STATUSES = ["ok", "backing_off", "quarantined"] as const;
const watchStatusList = sql.raw(WATCH_STATUSES.map((s) => `'${s}'`).join(", "));

export const companyWatch = pgTable(
  "company_watch",
  {
    id: id(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    ats: text("ats").notNull(),
    // The board's id at its ATS (Greenhouse board token, Lever company, Ashby org, ...).
    board: text("board").notNull(),
    // The board's own URL as Paul gave it, canonical.
    url: text("url").notNull(),
    // 1 dream, 2 target, 3 long tail: sets the cadence (SRC-012).
    tier: integer("tier").notNull(),
    status: text("status").notNull().default("ok"),
    nextPollAt: timestamp("next_poll_at", { withTimezone: true }).notNull().defaultNow(),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
    unmatchedPolls: integer("unmatched_polls").notNull().default(0),
    droppedPostings: integer("dropped_postings").notNull().default(0),
    threadStartedAt: timestamp("thread_started_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    // Polls in a row that answered OK with no postings at all (NS-356): Status flags a board
    // past EMPTY_AFTER (packages/domain) as possibly moved.
    consecutiveEmpty: integer("consecutive_empty").notNull().default(0),
    // The last failure's error name only (FetchRefused, TimeoutError...), never a message.
    lastError: text("last_error"),
    jobsFound: integer("jobs_found").notNull().default(0),
    // Who added it (NS-317): Paul himself, or Northstar from a board a posting named.
    origin: text("origin").notNull().default("paul"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("company_watch_board_unique").on(t.candidateId, t.ats, t.board),
    check("company_watch_origin_valid", sql`${t.origin} in ('paul', 'northstar')`),
    check("company_watch_ats_valid", sql`${t.ats} in (${watchKindList})`),
    check("company_watch_tier_valid", sql`${t.tier} in (1, 2, 3)`),
    check("company_watch_status_valid", sql`${t.status} in (${watchStatusList})`),
    check("company_watch_failures_nonnegative", sql`${t.consecutiveFailures} >= 0`),
    check("company_watch_empty_nonnegative", sql`${t.consecutiveEmpty} >= 0`),
    check("company_watch_url_https", sql`${t.url} ~ '^https://'`),
  ],
);

// Every board automatic discovery has seen (NS-317): one row per candidate and board, ever, so a
// board found once is never added again, even after Paul removes it, and today's rows that added
// a watch are the daily cap. Append-only (migration trigger), written only through
// `discoverBoard` (watch-write.ts). The ATS and board id only, never a posting or its text.
export const boardDiscovery = pgTable(
  "board_discovery",
  {
    id: id(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    ats: text("ats").notNull(),
    board: text("board").notNull(),
    // Whether this discovery added a watch (false when Paul already watched the board).
    added: boolean("added").notNull(),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("board_discovery_once").on(t.candidateId, t.ats, t.board),
    check("board_discovery_ats_valid", sql`${t.ats} in (${atsList})`),
    check("board_discovery_board_shape", sql`char_length(${t.board}) between 1 and 200`),
  ],
);

// A channel is independent of the link. A feed can point straight at an ATS posting.
export const jobChannel = pgTable(
  "job_channel",
  {
    candidateId: uuid("candidate_id").notNull(),
    jobId: uuid("job_id").notNull(),
    channel: text("channel").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("job_channel_once").on(t.candidateId, t.jobId, t.channel),
    check("job_channel_valid", sql`${t.channel} in ('direct','feed')`),
    foreignKey({
      name: "job_channel_same_candidate_fk",
      columns: [t.jobId, t.candidateId],
      foreignColumns: [job.id, job.candidateId],
    }),
  ],
);

// One receipt per delivered alert and one lead per distinct posting, scoped to the owner.
export const alertReceipt = pgTable(
  "linkedin_alert_receipt",
  {
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    digest: text("digest").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    cards: integer("cards").notNull(),
  },
  (t) => [unique("linkedin_receipt_once").on(t.candidateId, t.digest)],
);

// A single-job capture can precede an alert. A missed lookup records only
// its time so the next Check now prioritizes previously unchecked postings.
export const postingCheck = pgTable(
  "linkedin_posting_check",
  {
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    postingId: text("posting_id").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    jobId: uuid("job_id"),
    employerUrl: text("employer_url"),
  },
  (t) => [
    unique("linkedin_check_once").on(t.candidateId, t.postingId),
    check("linkedin_check_id", sql`${t.postingId} ~ '^[1-9][0-9]{0,19}$'`),
    check(
      "linkedin_check_destination",
      sql`(${t.jobId} is null and ${t.employerUrl} is null) or
      (${t.jobId} is not null and ${t.employerUrl} is not null and ${t.employerUrl} like 'https://_%' and length(${t.employerUrl}) <= 2048)`,
    ),
    foreignKey({
      name: "linkedin_check_owner_fk",
      columns: [t.jobId, t.candidateId],
      foreignColumns: [job.id, job.candidateId],
    }),
  ],
);

export const alertLead = pgTable(
  "linkedin_alert_lead",
  {
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id),
    postingId: text("posting_id").notNull(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location").notNull(),
    lastSeen: timestamp("last_seen", { withTimezone: true }).notNull(),
    jobId: uuid("job_id"),
    // Verified destination from Chrome or a user paste. Never sourced from an email.
    employerUrl: text("employer_url"),
  },
  (t) => [
    unique("linkedin_lead_once").on(t.candidateId, t.postingId),
    check(
      "linkedin_lead_employer_url_valid",
      sql`${t.employerUrl} is null or (${t.employerUrl} like 'https://_%' and length(${t.employerUrl}) <= 2048)`,
    ),
    foreignKey({
      name: "linkedin_lead_owner_fk",
      columns: [t.jobId, t.candidateId],
      foreignColumns: [job.id, job.candidateId],
    }),
  ],
);
