import type {
  AppliedTwin,
  alertCoverage,
  DuplicateContext,
  FitWhy,
  JobDetail,
  JobListItem,
  ScorableJob,
} from "@northstar/db";
import { employerJobUrl, siteName } from "@northstar/domain";
import { MAX_QUEUE_AGE_DAYS } from "@northstar/pipeline";
import { INVISIBLE_IN_WORK } from "@northstar/profile";
import {
  ageHours,
  freshness,
  postingUncheckable,
  queueScore,
  roleFamily,
} from "@northstar/sources";
import { z } from "zod";
import { POSTING_TEXT_MAX, postingText, unhiddenText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { employerPostingKey, sameRole } from "./linkedin-job-key.js";

// The jobs page (NS-130 slice 10, DNA-004, SRC-013), behind Paul's session. Read-only and plain
// code: recent job views use the queue's freshness × fit order. Keep the unfiltered
// Career DNA requirements read in fit order. bin.ts wires the readers; tests fake them.
// Titles, companies and places come from postings (untrusted): they pass postingText. No
// description or atom leaves the API. Since slice 11 each job's `why` (UX-014) adds check codes,
// must-have counts and at most WHY_MISSING_MAX unmatched must-haves, in the posting's own words
// through postingText; never a matched requirement, an atom id or text, or Paul's dealbreaker.

// Keep the existing 100-row response for Career DNA. The Jobs views page through all matches.
export const JOBS_PAGE_MAX = 100;
export const JOBS_PAGE_SIZE = 25;
// A job's why lists at most this many unmatched must-haves: the first ones the posting names.
export const WHY_MISSING_MAX = 5;

type JobTwin = AppliedTwin | DuplicateContext;

// Why a strong match isn't queued (NS-374 finding 6; `needs_google` since NS-423).
type NotQueued = "cant_prepare" | "too_old" | "needs_google";

export type JobsPorts = {
  alertCoverage?: (
    includeListings: boolean | "older",
  ) => Promise<Awaited<ReturnType<typeof alertCoverage>> | undefined>;
  directOnly?: () => Promise<Set<string>>;
  // Every job with its newest fit score (listJobs).
  jobs: () => Promise<
    Pick<
      JobListItem,
      | "id"
      | "status"
      | "title"
      | "company"
      | "location"
      | "postedAt"
      | "backlog"
      | "firstSeenAt"
      | "url"
      | "checkSource"
      | "linkedin"
      | "fit"
    >[]
  >;
  // Ready jobs whose posting isn't known to be closed (readScorableJobs), with their remote kind.
  open: () => Promise<Pick<ScorableJob, "id" | "remote">[]>;
  // Each listed job's newest score's evidence (readFitWhy), at most 100 ids.
  why: (jobIds: string[]) => Promise<Map<string, FitWhy>>;
  now: () => Date;
  // Jobs that already have their one application, and whether it is still open (NS-293,
  // readJobApplications). Absent: every job shows as not applied to.
  applications?: () => Promise<
    { jobId: string; applicationId: string; open: boolean; status?: string; ats?: string | null }[]
  >;
  saved?: (
    scope: "recent" | "all",
  ) => Promise<{ added: { jobId: string }[]; removed: Set<string> }>;
  removeSaved?: (jobId: string) => Promise<"exists" | "recorded" | "not_found">;
  // Paul's own "Queue it" (NS-293, queueJobForUser). Absent: POST /jobs/queue answers 503.
  queue?: (jobId: string) => Promise<QueueAnswer>;
  // Jobs at a company with an open application for another job (NS-354, readJobsAtAppliedCompanies).
  // Absent, or a failed read: no job is marked, and the list still shows.
  appliedCompanies?: () => Promise<Set<string>>;
  // Which of these jobs no application package can be built for (NS-374 finding 6,
  // readCantPrepare with the queue's own `mayOpen`). Absent, or a failed read: no job says why.
  cantPrepare?: (jobIds: string[]) => Promise<Set<string>>;
  // NS-423: of those it could otherwise prepare, the jobs the queue holds back only until the stored
  // Google reads are set up (an Oracle posting's code sign-in needs them). Absent means none.
  needsGoogle?: (jobIds: string[]) => Promise<Set<string>>;
  // NS-477: which jobs Paul applies to himself, the extension filling the form (a by-hand site or a
  // Copilot page, readPressSubmitJobs). Absent, or a failed read: no job says so.
  pressSubmit?: (jobIds: string[]) => Promise<Set<string>>;
  // Paul fills a draft's title and company (NS-338 slice 3, setJobField). Absent: 503.
  fill?: (input: { jobId: string; title: string; company: string }) => Promise<FillAnswer>;
  // One Fit Score pass after a fill, as after `jobs set`; a failure never fails the fill.
  score?: () => Promise<unknown>;
  // One job for its own page (the job queue, slice 1, readJobDetail); null when it isn't Paul's.
  // Absent: GET /jobs/detail answers 503.
  detail?: (jobId: string) => Promise<JobDetail | null>;
  // Jobs a stored duplicate suggestion pairs with a job Paul already applied to (NS-409,
  // readDuplicateContext): that job and its application. Absent, or a failed read: none.
  duplicates?: () => Promise<Map<string, JobTwin>>;
  // Which applications Paul starred (NS-405 slice 2, readKept). Absent or failing: none.
  kept?: (applicationIds: string[]) => Promise<Set<string>>;
  // Which removed applications Paul may put back (NS-417, readPutBackable).
  putBackable?: (applicationIds: string[]) => Promise<Set<string>>;
};

// What filling a draft came to (bin.ts maps setJobField onto it). Only a draft is filled here.
export type FillAnswer = { kind: "ready" | "draft" | "not_found" | "not_draft" };

// Paul's own words for a title or company: trimmed, 1–200 characters, none of the hidden characters
// postingText removes from postings (controls, formatting characters, line separators, and the
// blank-looking ones INVISIBLE_IN_WORK lists), so a stored title never pads or disguises a word.
const HIDDEN = new RegExp(`[\\p{Cc}\\p{Cf}\\u2028\\u2029]|${INVISIBLE_IN_WORK.source}`, "u");
const FieldText = z
  .string()
  .trim()
  .min(1)
  .max(POSTING_TEXT_MAX)
  .refine((t) => !HIDDEN.test(t));

// What queueing a job came to, as the route needs it (bin.ts maps queueJobForUser onto it).
export type QueueAnswer =
  | { kind: "added"; applicationId: string }
  | { kind: "already_added"; applicationId: string }
  | { kind: "linked_application" | "already_applied" | "not_found" | "draft" | "posting_closed" };

const LINKEDIN_HOST = /(^|\.)(linkedin\.com|lnkd\.in)\.?$/i;

// A link the page may show: https only, so a stored `javascript:` or `http:` link never renders.
// Normalized (`href`), the same form the page's safeHref gives, and never with a user name or
// password in it.
export function postingLink(url: string): string | null {
  try {
    const u = new URL(url);
    // A saved LinkedIn link may be a redirect, or an old capture with no
    // company destination. Never offer the LinkedIn page as the job site.
    if (LINKEDIN_HOST.test(u.hostname)) return employerJobUrl(url);
    return u.protocol === "https:" && u.username === "" && u.password === "" ? u.href : null;
  } catch {
    return null;
  }
}

const ExistingApplication = z.object({
  id: z.string().min(1),
  open: z.boolean(),
  status: z.string().optional(),
  source: z.string().nullable().optional(),
});
const Job = z.object({
  // Its place in the queue, 1 first: also the page's row key.
  rank: z.number().int(),
  // The job's id, for "Apply to this job" only (NS-293); the page never shows it.
  id: z.string().min(1).optional(),
  // A draft may need details even when nobody explicitly saved it.
  state: z.enum(["ready", "draft", "closed"]).optional(),
  saved: z.literal(true).optional(),
  linkedin: z.literal(true).optional(),
  // An alert alone has no job ID, grade or application.
  alert: z
    .object({
      postingId: z.string().regex(/^[1-9]\d{0,19}$/),
      seen: z.iso.datetime(),
      capturedDraft: z.literal(true).optional(),
    })
    .optional(),
  // Its one application, if it has one: still in the pipeline (`open`) or finished.
  application: ExistingApplication.nullable(),
  // No application of its own, but an open one at the same company (NS-354): Northstar won't queue
  // it, and Paul's "Prepare an application" still can.
  appliedAtCompany: z.boolean(),
  // The same role as a job Paul already applied to (NS-409): that job's title and company and its
  // application, so the page can name it and link there. Null when none, or the job has its own.
  duplicateOf: z
    .object({
      title: z.string().nullable(),
      company: z.string().nullable(),
      applicationId: z.string().min(1),
      status: z.string().optional(),
      source: z.string().nullable().optional(),
      confirmed: z.boolean().optional(),
      suggestionId: z.uuid().optional(),
    })
    .nullable(),
  // Why the queue leaves out this strong match (NS-374 finding 6), or null.
  notQueued: z.enum(["cant_prepare", "too_old", "needs_google"]).nullable(),
  // NS-477: Paul presses Submit himself on this job's site; the extension fills the form. Only
  // present when true.
  pressSubmit: z.literal(true).optional(),
  // NS-592: a ready posting not known closed whose link no liveness checker can read, so Northstar
  // can't tell whether it is still open. Only present when true; it never names the site.
  openUnverified: z.literal(true).optional(),
  title: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  remote: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  // Whole hours since it was posted, or first seen when the posting has no date.
  ageHours: z.number().int(),
  firstSeenOnly: z.literal(true).optional(),
  fit: z
    .object({
      score: z.number().int(),
      band: z.enum(["queue", "suggest", "skip"]),
      // The score's reason code ("ok", "dealbreaker", "below_threshold:mustHave"…; UX-014), or null
      // when it isn't one of those plain codes.
      reason: z.string().nullable(),
      stretch: z.boolean(),
    })
    .nullable(),
  url: z.string().nullable(),
  // Why the score is what it is (slice 11), or null when the job has no readable evidence.
  why: z
    .object({
      title: z.enum(["exact", "partial", "none", "unknown"]),
      // The job names a level Paul's seniority list doesn't include.
      levelMismatch: z.boolean(),
      pay: z.enum(["ok", "below", "unknown"]),
      place: z.enum(["ok", "mismatch", "unknown"]),
      mustHave: z.object({ matched: z.number().int(), total: z.number().int() }),
      missing: z.array(z.string()),
      dealbreaker: z.boolean(),
    })
    .nullable(),
});

// Clients without a view still receive a separate, bounded list of saves and drafts.
const Added = Job.omit({ rank: true, alert: true, saved: true, linkedin: true }).required({
  id: true,
  state: true,
});

const Output = z.object({
  alertsUnavailable: z.literal(true).optional(),
  linkedin: z
    .object({
      messages: z.number().int().nonnegative(),
      unique: z.number().int().nonnegative(),
      duplicates: z.number().int().nonnegative(),
      matched: z.number().int().nonnegative(),
      strong: z.number().int().nonnegative(),
      progress: z
        .object({
          unchecked: z.number().int().nonnegative(),
          skipped: z.number().int().nonnegative(),
          details: z.number().int().nonnegative(),
          scoring: z.number().int().nonnegative(),
          examples: z
            .array(
              z.object({
                postingId: z.string().regex(/^[1-9]\d{0,19}$/),
                title: z.string(),
                company: z.string(),
                checked: z.boolean(),
              }),
            )
            .max(20),
        })
        .optional(),
    })
    .optional(),
  role: z.string().nullable(),
  jobs: z.array(Job),
  more: z.boolean(),
  pagination: z
    .object({
      page: z.number().int().positive(),
      pages: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    })
    .optional(),
  // Null when the list of added jobs couldn't be read: the rest of the page still shows.
  added: z.array(Added).nullable(),
});

// Fit reasons are codes the scorer writes (packages/sources, fit/score.ts): only that shape passes.
const REASON = /^[a-z_]{1,40}(:[A-Za-z]{1,40})?$/;

const text = (s: string | null): string | null => (s === null ? null : postingText(s) || null);

// The stored evidence's shape (packages/sources, fit/score.ts Evidence), read leniently: extra
// fields (atom ids, model stamps) are dropped here and never reach the answer.
const Requirement = z.object({ requirement: z.string(), kind: z.enum(["must", "nice"]) });
const StoredEvidence = z.object({
  matched: z.array(Requirement),
  unmatched: z.array(Requirement),
  title: z.object({
    status: z.enum(["exact", "partial", "none", "unknown"]),
    levelMismatch: z.boolean(),
  }),
  pay: z.object({ status: z.enum(["ok", "below", "unknown"]) }),
  place: z.object({ status: z.enum(["ok", "mismatch", "unknown"]) }),
  dealbreaker: z.string().nullable(),
});

type Why = z.infer<typeof Job>["why"];

// One job's why, field by field from its stored evidence; null when it doesn't parse (an older
// score's shape), so the page shows the score without a why rather than a wrong one.
export function jobWhy(stored: FitWhy | undefined): Why {
  if (!stored) return null;
  const parsed = StoredEvidence.safeParse(stored.evidence);
  if (!parsed.success) return null;
  const e = parsed.data;
  const must = (r: { kind: string }) => r.kind === "must";
  const matched = e.matched.filter(must).length;
  const unmatched = e.unmatched.filter(must);
  return {
    title: e.title.status,
    levelMismatch: e.title.levelMismatch,
    pay: e.pay.status,
    place: e.place.status,
    mustHave: { matched, total: matched + unmatched.length },
    missing: unmatched
      .map((r) => postingText(r.requirement))
      .filter((r) => r !== "")
      .slice(0, WHY_MISSING_MAX),
    dealbreaker: e.dealbreaker !== null,
  };
}

// A job's description as its page shows it: the posting's own lines, each with its hidden
// characters gone and spaces collapsed (unhiddenText), empty lines dropped, at most
// DESCRIPTION_LINES lines of DESCRIPTION_LINE_MAX characters. Posting text is untrusted, so it
// only ever leaves the API as plain lines; the page renders them as text, never HTML.
export const DESCRIPTION_LINES = 200;
export const DESCRIPTION_LINE_MAX = 2_000;
export function descriptionLines(description: string | null): string[] {
  if (description === null) return [];
  return description
    .split(/\r\n|\r|\n|\u2028|\u2029/)
    .map((line) => Array.from(unhiddenText(line)).slice(0, DESCRIPTION_LINE_MAX).join(""))
    .filter((line) => line !== "")
    .slice(0, DESCRIPTION_LINES);
}

// The pay a posting states, or null when it states none. Only a plain three-letter currency code
// leaves the API (a stored currency is posting text); a negative number is never shown.
export function statedPay(salary: JobDetail["salary"]): {
  min: number | null;
  max: number | null;
  currency: string | null;
  period: "year" | "month" | "hour" | null;
} | null {
  const amount = (n: number | null) => (n !== null && Number.isFinite(n) && n > 0 ? n : null);
  const min = amount(salary.min);
  const max = amount(salary.max);
  if (min === null && max === null) return null;
  const currency =
    salary.currency !== null && /^[A-Z]{3}$/.test(salary.currency) ? salary.currency : null;
  return { min, max, currency, period: salary.period };
}

const Detail = z.object({
  id: z.string().min(1),
  // ready, a draft missing its title or company, or a posting known closed.
  state: z.enum(["ready", "draft", "closed"]),
  title: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  remote: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  pay: z
    .object({
      min: z.number().int().nullable(),
      max: z.number().int().nullable(),
      currency: z.string().nullable(),
      period: z.enum(["year", "month", "hour"]).nullable(),
    })
    .nullable(),
  ageHours: z.number().int(),
  firstSeenOnly: z.literal(true).optional(),
  description: z.array(z.string()),
  fit: Job.shape.fit,
  why: Job.shape.why,
  url: z.string().nullable(),
  // The job's one application, its status code (the page words it) and whether Paul starred it
  // (NS-405 slice 2), or null.
  application: z
    .object({
      id: z.string().min(1),
      status: z.string(),
      kept: z.boolean(),
      // Paul removed it and may put it back (NS-417).
      canPutBack: z.boolean(),
    })
    .nullable(),
  // As on Jobs: an open application at the same company (NS-354), and why the queue leaves out
  // this strong match (NS-374 finding 6), so "Prepare an application" here is an informed choice.
  appliedAtCompany: z.boolean(),
  duplicateOf: Job.shape.duplicateOf,
  notQueued: z.enum(["cant_prepare", "too_old", "needs_google"]).nullable(),
  // NS-477: Paul presses Submit himself on this job's site; the extension fills the form. Only
  // present when true.
  pressSubmit: z.literal(true).optional(),
  // NS-592: a ready posting not known closed whose link no liveness checker can read, so Northstar
  // can't tell whether it is still open. Only present when true; it never names the site.
  openUnverified: z.literal(true).optional(),
});

// NS-592: the liveness pass never checks a job with no checkable source, and skips one whose link it
// can't read; either way Northstar can't confirm the posting is still open.
const openUnverified = (source: { ats: string; url: string } | null): boolean =>
  source === null || postingUncheckable(source);

type DuplicateOf = z.infer<typeof Job.shape.duplicateOf>;

// The posting's board or hostname. Never expose credentials, paths or query strings.
function postingSource(ats: string | null | undefined, url: string | undefined) {
  if (ats) return siteName(ats);
  const link = url && postingLink(url);
  return link ? new URL(link).hostname : null;
}

// A job's duplicate line (NS-409): the twin's own title and company, cleaned like any posting
// field, and its application. Null for a job with its own application or no twin.
function duplicateOf(
  jobId: string,
  hasOwn: boolean,
  twins: Map<string, JobTwin>,
  named: Map<string, { title: string | null; company: string | null; url: string }>,
): DuplicateOf {
  const twin = twins.get(jobId);
  if (hasOwn || twin === undefined) return null;
  const n = named.get(twin.jobId);
  return {
    title: text(n?.title ?? null),
    company: text(n?.company ?? null),
    applicationId: twin.applicationId,
    ...("suggestionId" in twin
      ? {
          suggestionId: twin.suggestionId,
          confirmed: twin.confirmed,
          status: twin.status,
          source: postingSource(twin.ats, n?.url),
        }
      : {}),
  };
}

type Listing = NonNullable<Awaited<ReturnType<typeof alertCoverage>>["listings"]>[number];
type EmployerJob = Awaited<ReturnType<JobsPorts["jobs"]>>[number];
type LinkedListing = Listing & { employerUrl: string };
type FeedRow =
  | { j: EmployerJob; age: number; alert?: LinkedListing }
  | { j: null; age: number; alert: LinkedListing };

// Counts are distinct alert posting IDs across the whole 30-day window,
// independent of ranking, the selected role and the current page.
function alertProgress(
  listings: Listing[],
  named: Map<string, EmployerJob>,
  open: ReadonlyMap<string, unknown>,
  local: ReturnType<typeof localPostings>,
) {
  let unchecked = 0,
    skipped = 0,
    details = 0,
    scoring = 0;
  const examples = [];
  for (const row of listings) {
    const key = !row.jobId && row.employerUrl && employerPostingKey(row.employerUrl);
    const candidate = key && local.get(key);
    const job = row.jobId
      ? named.get(row.jobId)
      : candidate && sameRole(row, candidate)
        ? candidate
        : undefined;
    if (job?.status === "ready" && !open.has(job.id)) continue;
    if (
      !(row.employerUrl && employerJobUrl(row.employerUrl)) &&
      !(job && employerJobUrl(job.url))
    ) {
      if (row.checked) skipped++;
      else unchecked++;
      if (examples.length < 20)
        examples.push({
          postingId: row.postingId,
          title: postingText(row.title),
          company: postingText(row.company),
          checked: !!row.checked,
        });
    } else if (row.incomplete || job?.status !== "ready") details++;
    else if (!job.fit) scoring++;
  }
  return { unchecked, skipped, details, scoring, examples };
}

// Older Chrome checks saved a destination but no job ID. Reuse an existing
// open job even if its grade puts it outside the strong-match ranking. Index
// only destinations still needed by a card, once per Jobs request.
function localPostings(
  listings: Listing[],
  named: Map<string, EmployerJob>,
  open: ReadonlyMap<string, unknown>,
  now: Date,
  removed: ReadonlySet<string> | undefined,
  older: boolean,
) {
  const matches = new Map<string, EmployerJob | null | undefined>();
  for (const alert of listings) {
    if (alert.jobId || !alert.employerUrl) continue;
    const key = employerPostingKey(alert.employerUrl);
    if (key) matches.set(key, undefined);
  }
  if (!matches.size) return matches;
  for (const job of named.values()) {
    if (job.status !== "ready" || !open.has(job.id) || removed?.has(job.id)) continue;
    if (!older && ageHours(job.postedAt, job.firstSeenAt, now) > MAX_QUEUE_AGE_DAYS * 24) continue;
    const key = employerPostingKey(job.url);
    if (!key || !matches.has(key)) continue;
    // Never choose between multiple active jobs sharing a destination.
    matches.set(key, matches.get(key) === undefined ? job : null);
  }
  return matches;
}

// Keep the strong matches in their queue order. Mix in recent alerts newest
// first, before taking a page, so a busy board never hides the first emails.
// Reuse a linked employer row once, including its real score and application.
function jobsFeed(
  ranked: { j: EmployerJob; age: number }[],
  listings: Listing[],
  named: Map<string, EmployerJob>,
  open: ReadonlyMap<string, unknown>,
  role: string | undefined,
  now: Date,
  local: ReturnType<typeof localPostings>,
  rules: {
    saved: ReadonlySet<string>;
    retain: (j: EmployerJob) => boolean;
    hasApplicationOrTwin: (id: string) => boolean;
    matches: (row: FeedRow) => boolean;
  },
): FeedRow[] {
  if (!listings.length) return ranked;
  const { saved, retain, hasApplicationOrTwin, matches } = rules;
  const destinations = new Map<string, FeedRow & { alert: LinkedListing }>();
  const seen = new Set<string>();
  for (const alert of listings) {
    const linked = alert.jobId ? named.get(alert.jobId) : undefined;
    // A newer unresolved alert must not hide a usable link for the same job.
    const employerUrl =
      (alert.employerUrl ? employerJobUrl(alert.employerUrl) : null) ??
      (linked && employerJobUrl(linked.url));
    if (!employerUrl) continue;
    const key = employerPostingKey(employerUrl);
    if (!key) continue;
    const candidate = !alert.jobId && local.get(key);
    const job = candidate && sameRole(alert, candidate) ? candidate : linked;
    if (job && seen.has(job.id)) continue;
    const keep = job && retain(job);
    if (job?.status === "ready" && !open.has(job.id) && !keep) continue;
    const j = job && (job.status === "ready" || keep) ? job : null;
    const family = role === undefined ? null : roleFamily(job?.title ?? alert.title);
    if (role !== undefined && (!family || postingText(family) !== role)) continue;
    const existing = destinations.get(key);
    // Never let a second ID for the same destination hide an application
    // or duplicate decision behind a different job's preparation action.
    const separate =
      existing?.j &&
      j &&
      (saved.has(j.id) || saved.has(existing.j.id)) &&
      (hasApplicationOrTwin(j.id) || hasApplicationOrTwin(existing.j.id));
    if (!separate && existing && (!j || existing.j)) {
      // A separate save still needs its own identity checked against the winner.
      if (job && !saved.has(job.id)) seen.add(job.id);
      continue;
    }
    if (job) seen.add(job.id);
    destinations.set(separate && j ? `job:${j.id}` : key, {
      j,
      age: j ? ageHours(j.postedAt, j.firstSeenAt, now) : ageHours(null, alert.seen, now),
      alert: { ...alert, employerUrl },
    });
  }
  if (!destinations.size) return ranked;
  // An employer link can also be a personal save. Use the save's own
  // fields and application only when the destination and role both match.
  const jobs = ranked.filter(({ j, age }) => {
    if (seen.has(j.id)) return false;
    const key = employerPostingKey(j.url);
    if (!key) return true;
    const existing = destinations.get(key);
    if (!existing) return true;
    if (
      saved.has(j.id) &&
      (!existing.j || (!saved.has(existing.j.id) && !hasApplicationOrTwin(existing.j.id))) &&
      !hasApplicationOrTwin(j.id) &&
      (existing.alert.jobId || local.get(key) !== null) &&
      matches(existing) &&
      sameRole(j, existing.j ?? existing.alert)
    ) {
      destinations.set(key, { j, age, alert: existing.alert });
      return false;
    }
    // A shared careers URL alone cannot merge a different saved role.
    if (existing.j) return saved.has(j.id) || hasApplicationOrTwin(j.id) || j.status === "draft";
    destinations.delete(key);
    return true;
  });
  // Resolve the best row for a destination before filtering so an unlinked
  // duplicate cannot bring back an applied job as a new alert.
  const alerts = [...destinations.values()].filter(matches);
  const result: FeedRow[] = [];
  for (let i = 0; i < Math.max(jobs.length, alerts.length); i++) {
    const job = jobs[i];
    const alert = alerts[i];
    if (job) result.push(job);
    if (alert) result.push(alert);
  }
  return result;
}

const Browse = z.object({
  sort: z.enum(["fit", "newest", "company"]).optional(),
  // "alerts" is the address's public value (NS-486); the internal code still works for old links.
  source: z
    .enum(["alerts", "linkedin", "saved"])
    .transform((v) => (v === "linkedin" ? "alerts" : v))
    .optional(),
  work: Job.shape.remote.unwrap().optional(),
  score: z.enum(["70", "80", "90", "unscored"]).optional(),
  age: z.enum(["1", "7", "14"]).optional(),
  q: z.string().max(100).optional(),
});

// Filter the same deduplicated rows the user sees. A linked alert takes its
// fields from the employer job, while a link-only alert has no grade or work mode.
function browseJobs(
  rows: FeedRow[],
  { sort, source, work, score, age, q }: z.infer<typeof Browse>,
  remoteOf: ReadonlyMap<string, ScorableJob["remote"]>,
  saved: ReadonlySet<string>,
  linkedin: (j: EmployerJob) => boolean,
) {
  if (!sort && !source && !work && !score && !age && !q) return rows;
  const query = unhiddenText(q ?? "").toLowerCase();
  const maxHours = age ? Number(age) * 24 : Infinity;
  const minimum = score && score !== "unscored" ? Number(score) : undefined;
  const grade = ({ j }: FeedRow) => (j?.fit ? Math.round(j.fit.score) : -1);
  const filtered = rows.filter((row) => {
    if (source === "alerts" && !row.alert && !(row.j && linkedin(row.j))) return false;
    if (source === "saved" && !(row.j && saved.has(row.j.id))) return false;
    if (work && (!row.j || remoteOf.get(row.j.id) !== work)) return false;
    if (row.age > maxHours) return false;
    if (score === "unscored" && row.j?.fit) return false;
    if (minimum !== undefined && grade(row) < minimum) return false;
    if (!query) return true;
    const fields = row.j ?? row.alert;
    return [fields.title, fields.company, fields.location].some((s) =>
      text(s)?.toLowerCase().includes(query),
    );
  });

  // Keep full timestamp precision until after paging. Ties retain the
  // original recommendation order. Missing grades and employer names come last.
  if (sort === "newest") return filtered.sort((a, b) => a.age - b.age);
  if (sort === "fit") return filtered.sort((a, b) => grade(b) - grade(a) || a.age - b.age);
  if (sort === "company") {
    const names = new Intl.Collator("en", { sensitivity: "base", numeric: true });
    return filtered
      .map((row) => ({ row, name: text((row.j ?? row.alert).company) }))
      .sort((a, b) =>
        a.name && b.name ? names.compare(a.name, b.name) : Number(!a.name) - Number(!b.name),
      )
      .map(({ row }) => row);
  }
  return filtered;
}

export function jobsEndpoints(ports: JobsPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/jobs",
    auth: "session",
    // A direction's role, as /career-dna/directions shows it (postingText of a role family).
    input: Browse.extend({
      role: z.string().min(1).max(POSTING_TEXT_MAX).optional(),
      direct: z.enum(["true"]).optional(),
      strong: z.enum(["true"]).optional(),
      view: z.enum(["recent", "fresh", "suggested", "older"]).optional(),
      focus: z
        .string()
        .regex(/^[A-Za-z0-9-]{1,100}$/)
        .optional(),
      page: z
        .string()
        .regex(/^[1-9]\d{0,7}$/)
        .optional(),
    }),
    output: Output,
    handler: async ({ role, strong, direct, view, page, focus, ...browse }) => {
      let directIds: Set<string> | undefined;
      let all: Awaited<ReturnType<JobsPorts["jobs"]>>;
      let open: Awaited<ReturnType<JobsPorts["open"]>>;
      try {
        if (direct && !ports.directOnly) return { ok: false, status: 503, error: "unavailable" };
        [all, open, directIds] = await Promise.all([
          ports.jobs(),
          ports.open(),
          direct ? ports.directOnly?.() : undefined,
        ]);
      } catch {
        // Postgres down: the page says the jobs can't be read, never that there are none.
        return { ok: false, status: 503, error: "unavailable" };
      }
      const remoteOf = new Map(open.map((j) => [j.id, j.remote]));
      const now = ports.now();
      // Which jobs already have an application. A failed read leaves every job without one, so
      // the button still shows; the queue route refuses a second application anyway.
      const named = new Map(all.map((j) => [j.id, j]));
      let applied = new Map<string, z.infer<typeof ExistingApplication>>();
      try {
        const rows = (await ports.applications?.()) ?? [];
        applied = new Map(
          rows.map((r) => [
            r.jobId,
            {
              id: r.applicationId,
              open: r.open,
              ...(r.status
                ? { status: r.status, source: postingSource(r.ats, named.get(r.jobId)?.url) }
                : {}),
            },
          ]),
        );
      } catch {
        applied = new Map();
      }
      let appliedAt = new Set<string>();
      try {
        appliedAt = (await ports.appliedCompanies?.()) ?? new Set();
      } catch {
        appliedAt = new Set();
      }
      let twins = new Map<string, JobTwin>();
      try {
        twins = (await ports.duplicates?.()) ?? new Map();
      } catch {
        twins = new Map();
      }
      const includeListings = !!view && !direct && !strong;
      const coverage = await ports
        .alertCoverage?.(includeListings && view === "older" ? "older" : includeListings)
        .catch(() => null);
      const unapplied = (id: string) => {
        const twin = twins.get(id);
        return !applied.has(id) && !(twin && "confirmed" in twin && twin.confirmed);
      };
      const saved = await ports.saved?.(view ? "all" : "recent").catch(() => null);
      const savedIds = new Set(saved?.added.map((entry) => entry.jobId));
      const visibleDraft = (j: EmployerJob) =>
        j.status === "draft" && saved !== null && !saved?.removed.has(j.id);
      const includeSavedOrDraft = (j: EmployerJob) =>
        view === "recent" && !direct && !strong && (savedIds.has(j.id) || visibleDraft(j));
      const linkedin = (j: EmployerJob) =>
        !!j.linkedin ||
        !!coverage?.jobIds.has(j.id) ||
        LINKEDIN_HOST.test(URL.parse(j.url)?.hostname ?? "");
      const displayLink = (j: EmployerJob) =>
        linkedin(j) ? employerJobUrl(j.url) : postingLink(j.url);
      // Every filter runs before pagination. Otherwise one page of old, high-scoring
      // or already applied jobs can hide every fresh match, including on Activity.
      const ranked = all
        .filter((j) => includeSavedOrDraft(j) || (j.status === "ready" && remoteOf.has(j.id)))
        .filter((j) => !directIds || directIds.has(j.id))
        .filter((j) => {
          if (includeSavedOrDraft(j)) return true;
          if (view === "suggested") return j.fit?.band === "suggest" && j.fit.reason === "ok";
          return (!view && !strong) || j.fit?.band === "queue";
        })
        .filter((j) => view !== "fresh" || unapplied(j.id))
        .filter((j) => {
          if (role === undefined) return true;
          const family = roleFamily(j.title);
          return family !== null && postingText(family) === role;
        })
        .map((j) => {
          const age = ageHours(j.postedAt, j.firstSeenAt, now);
          const score = j.fit?.score ?? -1;
          const priority = view
            ? queueScore(j.backlog ? 0 : freshness(age), j.fit ? score / 100 : null)
            : score;
          return { j, age, priority };
        })
        .filter(({ j, age }) => {
          if (!view || includeSavedOrDraft(j)) return true;
          const recent = age <= MAX_QUEUE_AGE_DAYS * 24;
          return view === "older" ? !recent : recent;
        })
        .filter(({ j }) => !linkedin(j) || employerJobUrl(j.url) !== null)
        .sort((a, b) => b.priority - a.priority || a.age - b.age || a.j.id.localeCompare(b.j.id));
      const listings = includeListings ? (coverage?.listings ?? []) : [];
      const local = localPostings(listings, named, remoteOf, now, saved?.removed, view === "older");
      const rows = jobsFeed(ranked, listings, named, remoteOf, role, now, local, {
        saved: savedIds,
        retain: (j) => visibleDraft(j) || includeSavedOrDraft(j),
        hasApplicationOrTwin: (id) => applied.has(id) || twins.has(id),
        matches: ({ j, age, alert }) => {
          const id = j?.id ?? alert?.jobId;
          if (id && saved?.removed.has(id)) return false;
          if (view === "recent") return true;
          // Draft alerts were already browsable by receipt date. Exposing
          // their local fields must not move them into a different view.
          const viewAge = j?.status === "draft" && alert ? ageHours(null, alert.seen, now) : age;
          if (viewAge > MAX_QUEUE_AGE_DAYS * 24) return view === "older";
          if (view === "fresh") return !id || unapplied(id);
          return (
            view === "suggested" &&
            j?.status === "ready" &&
            j.fit?.band === "suggest" &&
            j.fit.reason === "ok"
          );
        },
      });
      const feed = browseJobs(rows, browse, remoteOf, savedIds, linkedin);
      const size = view || page ? JOBS_PAGE_SIZE : JOBS_PAGE_MAX;
      const pages = Math.ceil(feed.length / size);
      // A scan can close the last positions while the user is looking at them.
      const target = view === "recent" && focus ? feed.findIndex(({ j }) => j?.id === focus) : -1;
      const current =
        target >= 0 ? Math.floor(target / size) + 1 : Math.min(Number(page ?? 1), pages || 1);
      const offset = (current - 1) * size;
      const shown = feed.slice(offset, offset + size);
      const visible = new Set(shown.flatMap(({ j }) => (j ? [j.id] : [])));
      if (!view) for (const id of savedIds) visible.add(id);
      // Why the queue leaves out a strong match with no application (NS-374 finding 6): the
      // queueing rule's own checks, age first as the pass checks it. A job at a company Paul
      // already applied to has its own line (NS-354), so it gets none here.
      const queueBand = all.filter(
        (j) =>
          visible.has(j.id) &&
          j.status === "ready" &&
          remoteOf.has(j.id) &&
          j.fit?.band === "queue" &&
          !applied.has(j.id) &&
          !appliedAt.has(j.id) &&
          !twins.has(j.id),
      );
      let cantPrepare = new Set<string>();
      let needsGoogle = new Set<string>();
      try {
        cantPrepare = (await ports.cantPrepare?.(queueBand.map((j) => j.id))) ?? new Set();
        needsGoogle = (await ports.needsGoogle?.(queueBand.map((j) => j.id))) ?? new Set();
      } catch {
        // No reason rather than a wrong one; the list still answers.
        cantPrepare = new Set();
        needsGoogle = new Set();
      }
      let pressSubmit = new Set<string>();
      try {
        pressSubmit = (await ports.pressSubmit?.([...visible])) ?? new Set();
      } catch {
        // The list still answers; no job says how it is sent.
        pressSubmit = new Set();
      }
      const notQueued = new Map<string, NotQueued>();
      for (const j of queueBand) {
        if (ageHours(j.postedAt, j.firstSeenAt, now) > MAX_QUEUE_AGE_DAYS * 24) {
          notQueued.set(j.id, "too_old");
        } else if (cantPrepare.has(j.id)) {
          notQueued.set(j.id, "cant_prepare");
        } else if (needsGoogle.has(j.id)) {
          notQueued.set(j.id, "needs_google");
        }
      }
      let whys = new Map<string, FitWhy>();
      try {
        // A full page plus Saved jobs can exceed readFitWhy's 100-ID bound.
        const ids = [...visible].filter((id) => named.get(id)?.fit);
        for (let i = 0; i < ids.length; i += JOBS_PAGE_MAX) {
          const batch = await ports.why(ids.slice(i, i + JOBS_PAGE_MAX));
          for (const [id, why] of batch) whys.set(id, why);
        }
      } catch {
        // The list still answers; each job shows its score without a why.
        whys = new Map();
      }
      const stateOf = (j: EmployerJob): z.infer<typeof Added>["state"] =>
        j.status === "draft" ? "draft" : remoteOf.has(j.id) ? "ready" : "closed";
      const jobFields = (j: EmployerJob) => ({
        id: j.id,
        application: applied.get(j.id) ?? null,
        appliedAtCompany: appliedAt.has(j.id),
        duplicateOf: duplicateOf(j.id, applied.has(j.id), twins, named),
        notQueued: notQueued.get(j.id) ?? null,
        ...(pressSubmit.has(j.id) ? { pressSubmit: true as const } : {}),
        // Ready and not known closed (`remoteOf` holds only open jobs), but uncheckable (NS-592).
        ...(j.status === "ready" && remoteOf.has(j.id) && openUnverified(j.checkSource)
          ? { openUnverified: true as const }
          : {}),
        title: text(j.title),
        company: text(j.company),
        location: text(j.location),
        remote: remoteOf.get(j.id) ?? null,
        ...(j.postedAt === null ? { firstSeenOnly: true as const } : {}),
        fit: j.fit
          ? {
              score: Math.round(j.fit.score),
              band: j.fit.band,
              reason: REASON.test(j.fit.reason) ? j.fit.reason : null,
              stretch: j.fit.stretch,
            }
          : null,
        why: j.fit ? jobWhy(whys.get(j.id)) : null,
      });
      // View requests already contain their visible saves. Keep the failure
      // signal so a live refresh can retain the previous page on a partial read.
      let added: z.infer<typeof Added>[] | null = saved === null ? null : [];
      if (!view && saved !== null) {
        const drafts = all
          .filter(visibleDraft)
          .sort(
            (a, b) => b.firstSeenAt.getTime() - a.firstSeenAt.getTime() || a.id.localeCompare(b.id),
          )
          .slice(0, 50);
        const ids = [...new Set([...drafts.map((j) => j.id), ...savedIds])];
        added = ids.flatMap((jobId) => {
          const j = named.get(jobId);
          if (!j || (LINKEDIN_HOST.test(URL.parse(j.url)?.hostname ?? "") && !postingLink(j.url)))
            return [];
          // A job is a draft or ready (job_status_valid); a status this list doesn't know is left out.
          if (j.status !== "ready" && j.status !== "draft") return [];
          return [
            {
              ...jobFields(j),
              state: stateOf(j),
              ageHours: Math.max(0, Math.floor(ageHours(j.postedAt, j.firstSeenAt, now))),
              url: displayLink(j),
            },
          ];
        });
      }
      // Counts cover the whole inbox, independent of role, source and page filters.
      const matched = coverage
        ? all.filter((j) => remoteOf.has(j.id) && coverage.jobIds.has(j.id))
        : [];
      return {
        ok: true,
        body: {
          ...(includeListings && coverage === null ? { alertsUnavailable: true as const } : {}),
          ...(coverage?.messages
            ? {
                linkedin: {
                  ...(includeListings && view === "recent" && coverage.listings
                    ? { progress: alertProgress(coverage.listings, named, remoteOf, local) }
                    : {}),
                  messages: coverage.messages,
                  unique: coverage.unique,
                  duplicates: coverage.duplicates,
                  matched: matched.length,
                  strong: matched.filter((j) => j.fit?.band === "queue").length,
                },
              }
            : {}),
          role: role ?? null,
          jobs: shown.map(({ j, age, alert }, i) => {
            const common = {
              rank: offset + i + 1,
              ageHours: Math.max(0, Math.floor(age)),
              ...(alert
                ? {
                    alert: {
                      postingId: alert.postingId,
                      seen: alert.seen.toISOString(),
                      ...(j?.status !== "ready" && alert.jobId
                        ? { capturedDraft: true as const }
                        : {}),
                    },
                  }
                : {}),
            };
            if (!j)
              return {
                ...common,
                title: postingText(alert.title),
                company: postingText(alert.company),
                location: postingText(alert.location),
                application: null,
                appliedAtCompany: false,
                duplicateOf: null,
                notQueued: null,
                remote: null,
                fit: null,
                why: null,
                url: alert.employerUrl,
              };
            return {
              ...common,
              ...jobFields(j),
              ...(view && savedIds.has(j.id) ? { saved: true as const } : {}),
              ...(view && (savedIds.has(j.id) || visibleDraft(j)) ? { state: stateOf(j) } : {}),
              ...(view && !alert && linkedin(j) ? { linkedin: true as const } : {}),
              url: alert?.employerUrl ?? displayLink(j),
            };
          }),
          more: current < pages,
          ...(view || page ? { pagination: { page: current, pages, total: feed.length } } : {}),
          added,
        },
      };
    },
  });
  // "Apply to this job" (NS-293): the job becomes a queued application, so the next pipeline run
  // prepares its package for Paul's approval. Nothing is sent from here.
  const queue = endpoint({
    method: "POST",
    path: "/jobs/queue",
    auth: "session",
    input: z.object({ jobId: z.uuid() }),
    output: z.object({
      result: z.enum(["added", "already_added"]),
      applicationId: z.uuid(),
    }),
    handler: async ({ jobId }) => {
      if (!ports.queue) return { ok: false, status: 503, error: "unavailable" };
      let answer: QueueAnswer;
      try {
        answer = await ports.queue(jobId);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (answer.kind === "added" || answer.kind === "already_added") {
        return { ok: true, body: { result: answer.kind, applicationId: answer.applicationId } };
      }
      if (answer.kind === "not_found") return { ok: false, status: 404, error: "not_found" };
      return { ok: false, status: 409, error: answer.kind };
    },
  });
  // "Fill it in" on a draft Paul added (NS-338 slice 3): its title and company through
  // setJobField, the `jobs set` write path, then one scoring pass. Nothing is fetched or sent.
  const fill = endpoint({
    method: "POST",
    path: "/jobs/fill",
    auth: "session",
    input: z.object({ jobId: z.uuid(), title: FieldText, company: FieldText }),
    output: z.object({ result: z.enum(["ready", "draft"]) }),
    handler: async (input, { span }) => {
      if (!ports.fill) return { ok: false, status: 503, error: "unavailable" };
      let answer: FillAnswer;
      try {
        answer = await ports.fill(input);
      } catch {
        // Never the database's message: it can quote the values.
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (answer.kind === "not_found") return { ok: false, status: 404, error: "not_found" };
      if (answer.kind === "not_draft") return { ok: false, status: 409, error: "not_draft" };
      try {
        await ports.score?.();
      } catch (error) {
        // The fill stands; the next pass scores it. The error's class only.
        span.setAttribute("jobs.fill_score_error", error instanceof Error ? error.name : "Error");
      }
      return { ok: true, body: { result: answer.kind } };
    },
  });
  // One job's own page (the job queue, slice 1): the posting's description, stated pay, place,
  // fit and why, and its application. Read-only; every posting field is cleaned here.
  const detail = endpoint({
    method: "GET",
    path: "/jobs/detail",
    auth: "session",
    input: z.object({ id: z.uuid() }),
    output: Detail,
    handler: async ({ id }) => {
      if (!ports.detail) return { ok: false, status: 503, error: "unavailable" };
      let job: JobDetail | null;
      try {
        job = await ports.detail(id);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (job === null) return { ok: false, status: 404, error: "not_found" };
      let why: Why = null;
      if (job.fit !== null) {
        try {
          why = jobWhy((await ports.why([id])).get(id));
        } catch {
          // The page still shows the score, without a why.
          why = null;
        }
      }
      const age = ageHours(job.postedAt, job.firstSeenAt, ports.now());
      const status = String(job.application?.status ?? "");
      let kept = false;
      if (job.application !== null) {
        try {
          kept = (await ports.kept?.([job.application.id]))?.has(job.application.id) ?? false;
        } catch {
          kept = false;
        }
      }
      // A failed read only hides "Put it back" (NS-417).
      let canPutBack = false;
      if (job.application !== null) {
        try {
          canPutBack =
            (await ports.putBackable?.([job.application.id]))?.has(job.application.id) ?? false;
        } catch {
          canPutBack = false;
        }
      }
      // The same reads GET /jobs uses; a failed one leaves the line off, never a wrong one.
      let appliedAtCompany = false;
      try {
        appliedAtCompany = (await ports.appliedCompanies?.())?.has(id) ?? false;
      } catch {
        appliedAtCompany = false;
      }
      // The job's duplicate line (NS-409); its twin's names come from the same list Jobs reads.
      let duplicate: DuplicateOf = null;
      try {
        const twins = (await ports.duplicates?.()) ?? new Map();
        if (job.application === null && twins.has(id)) {
          const all = await ports.jobs();
          const named = new Map(all.map((j) => [j.id, j]));
          duplicate = duplicateOf(id, false, twins, named);
        }
      } catch {
        duplicate = null;
      }
      let notQueued: NotQueued | null = null;
      if (
        job.status === "ready" &&
        !job.closed &&
        job.fit?.band === "queue" &&
        job.application === null &&
        !appliedAtCompany &&
        duplicate === null
      ) {
        if (age > MAX_QUEUE_AGE_DAYS * 24) notQueued = "too_old";
        else {
          try {
            if ((await ports.cantPrepare?.([id]))?.has(id)) notQueued = "cant_prepare";
            else if ((await ports.needsGoogle?.([id]))?.has(id)) notQueued = "needs_google";
          } catch {
            notQueued = null;
          }
        }
      }
      let pressSubmit = false;
      try {
        pressSubmit = (await ports.pressSubmit?.([id]))?.has(id) ?? false;
      } catch {
        pressSubmit = false;
      }
      return {
        ok: true,
        body: {
          id: job.id,
          state: job.status === "draft" ? "draft" : job.closed ? "closed" : "ready",
          ...(job.status === "ready" && !job.closed && openUnverified(job.checkSource)
            ? { openUnverified: true as const }
            : {}),
          title: text(job.title),
          company: text(job.company),
          location: text(job.location),
          remote: job.remote,
          pay: statedPay(job.salary),
          ageHours: Math.max(0, Math.floor(age)),
          ...(job.postedAt === null ? { firstSeenOnly: true as const } : {}),
          description: descriptionLines(job.description),
          fit: job.fit
            ? {
                score: Math.round(job.fit.score),
                band: job.fit.band,
                reason: REASON.test(job.fit.reason) ? job.fit.reason : null,
                stretch: job.fit.stretch,
              }
            : null,
          why,
          url: postingLink(job.url),
          application:
            job.application === null
              ? null
              : {
                  id: job.application.id,
                  status: /^[a-z_]{1,40}$/.test(status) ? status : "",
                  kept,
                  canPutBack,
                },
          appliedAtCompany,
          duplicateOf: duplicate,
          notQueued,
          ...(pressSubmit ? { pressSubmit: true as const } : {}),
        },
      };
    },
  });
  const remove = endpoint({
    method: "POST",
    path: "/jobs/remove-saved",
    auth: "session",
    input: z.object({ jobId: z.uuid() }),
    output: z.object({ removed: z.literal(true) }),
    handler: async ({ jobId }) => {
      if (!ports.removeSaved) return { ok: false, status: 503, error: "unavailable" };
      try {
        if ((await ports.removeSaved(jobId)) === "not_found")
          return { ok: false, status: 404, error: "not_found" };
        return { ok: true, body: { removed: true as const } };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [list, queue, fill, detail, remove];
}
