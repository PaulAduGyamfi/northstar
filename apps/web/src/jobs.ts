import { z } from "zod";
import { safeHref } from "./handoffs";

// The jobs page (NS-130 slice 10): the API's answer and the plain words each job is shown in.
// Titles, companies and places come from job postings: the API has already cut them and removed
// hidden characters, and the page shows them as text only. Links are https only (the API drops
// any other), and the page checks again before rendering one.

// The job Paul already applied to that this one looks like (NS-409): its title and company as the
// API cleaned them, and its application.
export const DuplicateOf = z.object({
  title: z.string().nullable(),
  company: z.string().nullable(),
  applicationId: z.string().min(1),
  suggestionId: z.uuid().optional(),
  status: z.string().optional(),
  source: z.string().nullable().optional(),
  confirmed: z.boolean().optional(),
});

const ExistingApplication = z.object({
  id: z.string(),
  open: z.boolean(),
  status: z.string().optional(),
  source: z.string().nullable().optional(),
});
const ListingState = z.enum(["ready", "draft", "closed"]);
const Job = z.object({
  // A posting can be both a personal save and a LinkedIn import. A draft
  // alone is not evidence that the person chose to save it.
  saved: z.literal(true).optional(),
  linkedin: z.literal(true).optional(),
  state: ListingState.optional(),
  // Its place in the queue, 1 first: the row key.
  rank: z.number(),
  alert: z
    .object({
      postingId: z.string().regex(/^[1-9]\d{0,19}$/),
      seen: z.iso.datetime(),
      capturedDraft: z.literal(true).optional(),
    })
    .optional(),
  title: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  remote: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  ageHours: z.number(),
  firstSeenOnly: z.boolean().optional(),
  fit: z
    .object({
      score: z.number(),
      band: z.enum(["queue", "suggest", "skip"]),
      reason: z.string().nullable(),
      stretch: z.boolean(),
    })
    .nullable(),
  url: z.string().nullable(),
  // Why the score is what it is (slice 11): codes and counts, and unmatched must-haves in the
  // posting's own words. Optional so a page served before the API's slice 11 still reads.
  why: z
    .object({
      title: z.string(),
      levelMismatch: z.boolean(),
      pay: z.string(),
      place: z.string(),
      mustHave: z.object({ matched: z.number(), total: z.number() }),
      missing: z.array(z.string()),
      dealbreaker: z.boolean(),
    })
    .nullable()
    .optional(),
  // The job's id, for "Prepare an application" only (NS-293), and its one application if it has
  // one. Optional so a page served before the API's NS-293 still reads (no button then).
  id: z.string().optional(),
  application: ExistingApplication.nullable().optional(),
  // An open application at the same company (NS-354). Optional: an older API sends none.
  appliedAtCompany: z.boolean().optional(),
  // The same role as a job Paul already applied to (NS-409). Optional: an older API sends none.
  duplicateOf: DuplicateOf.nullable().optional(),
  // Why the queue leaves out this strong match (NS-374 finding 6). Optional: an older API sends none.
  notQueued: z.enum(["cant_prepare", "too_old", "needs_google"]).nullable().optional(),
  // NS-477: Paul presses Submit on this job's own site and the extension fills the form.
  pressSubmit: z.literal(true).optional(),
  // NS-592: Northstar can't check whether this posting is still open. Only present when true.
  openUnverified: z.literal(true).optional(),
});
export type JobView = z.infer<typeof Job>;

const RECENT_HOURS = 30 * 24;
export function freshMatch(job: JobView) {
  return (
    (job.fit?.band === "queue" || !!job.alert) &&
    job.ageHours <= RECENT_HOURS &&
    !job.application &&
    !job.duplicateOf?.confirmed
  );
}

// Saved jobs share the match evidence and metadata of ranked jobs. Older
// servers returned only the score and band, without location or posting age.
const AddedJob = Job.omit({ rank: true, alert: true })
  .partial({ location: true, remote: true, ageHours: true })
  .extend({
    id: z.string(),
    state: ListingState,
    application: ExistingApplication.nullable(),
    fit: Job.shape.fit.unwrap().partial({ reason: true, stretch: true }).nullable(),
  });
export type AddedJobView = z.infer<typeof AddedJob>;

export const JobsBody = z.object({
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
  // Null when the API couldn't read them; missing from an API served before NS-338.
  added: z.array(AddedJob).nullable().optional(),
});
export type JobsView = z.infer<typeof JobsBody>;

// How long ago it was posted, in the feed's own style ("Posted 12 min ago" is too fine here).
export function postedWords(
  age: number | Pick<JobView, "ageHours" | "firstSeenOnly" | "alert" | "id">,
): string {
  const hours = typeof age === "number" ? age : age.ageHours;
  const label =
    typeof age !== "number" && age.alert && !age.id
      ? "Received"
      : typeof age !== "number" && age.firstSeenOnly
        ? "First seen"
        : "Posted";
  if (hours < 1) return `${label} in the last hour`;
  if (hours < 24) return hours === 1 ? `${label} 1 hour ago` : `${label} ${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? `${label} yesterday` : `${label} ${days} days ago`;
}

// The MAT-003 band in Paul's words.
const BAND_WORDS = {
  queue: "strong match",
  suggest: "worth a look",
  skip: "weak match",
} as const;

// What keeps every job from getting a match score (NS-312): no resume to match against, or no
// search preferences (scoring then stops before it starts, `no_preferences`). null when nothing
// does, or when setup can't be read, so an unknown never asks for something Paul already added.
export type ScoreBlock = "resume" | "preferences" | null;
export const scoreBlock = (setup: { resume: boolean; preferences: boolean } | null): ScoreBlock =>
  setup === null ? null : !setup.resume ? "resume" : !setup.preferences ? "preferences" : null;

// A job with no score yet says why and what to add, or that a score is on its way.
const UNSCORED: Record<"resume" | "preferences", string> = {
  resume: "No match score: add your resume",
  preferences: "No match score: say what jobs you want",
};
// How many of the title, pay and place checks the scorer couldn't make (NS-432): each counts as
// passed in the score, so a score with unknowns says so instead of reading as a bare 100.
export function unknownChecks(why: JobView["why"] | undefined): number {
  if (!why) return 0;
  return [why.title, why.pay, why.place].filter((c) => c === "unknown").length;
}

// A ring only has room for the number. Keep any limits on the score in sight,
// using the same checks and reasons as the full description in fitWords.
export function fitNote(fit: JobView["fit"], why?: JobView["why"]): string | null {
  if (!fit) return null;
  const unknown = unknownChecks(why);
  const notes = [
    unknown ? `${unknown} ${unknown === 1 ? "check" : "checks"} unknown` : null,
    fit.stretch ? "a stretch" : null,
    reasonWords(fit.reason),
  ];
  return notes.filter(Boolean).join(" · ") || null;
}

export function fitWords(
  fit: JobView["fit"],
  block: ScoreBlock = null,
  why: JobView["why"] | undefined = null,
): string {
  if (fit === null) return block === null ? "Checking how well it fits you" : UNSCORED[block];
  const reason = reasonWords(fit.reason);
  const unknown = unknownChecks(why);
  const score =
    unknown === 0
      ? `Fit ${fit.score} out of 100`
      : `Fit ${fit.score} on what Northstar could check, ${unknown} unknown`;
  return `${score} · ${BAND_WORDS[fit.band]}${reason ? ` (${reason})` : ""}${fit.stretch ? " · a stretch" : ""}`;
}

// The score's part names, as the scorer's `below_threshold:<part>` reasons name them.
// (COMPONENTS in packages/sources, fit/score.ts.)
const PART_WORDS: Record<string, string> = {
  title: "the title",
  mustHave: "must-have skills",
  niceToHave: "nice-to-have skills",
  preference: "your preferences",
};

// Why a job got its band (UX-014), from the scorer's reason code. "ok" needs no words; an unknown
// code is left out, never shown raw. `jobs why <id>` has the full evidence.
export function reasonWords(reason: string | null): string | null {
  if (reason === null || reason === "ok") return null;
  if (reason === "dealbreaker") return "matches one of your dealbreakers";
  if (reason === "below_comp_floor") return "pay is below your floor";
  if (reason === "off_target_title") return "title falls outside your target roles";
  if (reason === "no_evidence") return "nothing on your resume to match yet";
  if (reason === "no_resume_match") return "no work on your resume matched the job";
  const part = /^below_threshold:([A-Za-z]+)$/.exec(reason)?.[1];
  const word = part === undefined ? undefined : PART_WORDS[part];
  return word === undefined ? null : `weakest on ${word}`;
}

// Each check's code in words (packages/sources, fit/score.ts). The scorer answers "unknown" for
// several reasons (no title on the job or no target titles; pay unstated, in another currency or
// no floor set; no places set or none stated), so its words say only that it couldn't compare.
// An unknown code is left out, never shown raw.
const TITLE_WORDS: Record<string, string> = {
  exact: "Title: matches your target titles",
  partial: "Title: close to your target titles",
  none: "Title: not one of your target titles",
  unknown: "Title: can't check against your target titles",
};
const PAY_WORDS: Record<string, string> = {
  ok: "Pay: meets your floor",
  below: "Pay: below your floor",
  unknown: "Pay: can't compare with your floor",
};
const PLACE_WORDS: Record<string, string> = {
  ok: "Place: fits your locations",
  mismatch: "Place: outside your locations",
  unknown: "Place: can't check against your places",
};

// A job's why (UX-014) as lines under its score: each check, how many must-haves Paul's
// experience backs, which ones it doesn't show, and a dealbreaker without its words.
export function whyLines(why: JobView["why"]): string[] {
  if (why === null || why === undefined) return [];
  const lines: string[] = [];
  const title = TITLE_WORDS[why.title];
  if (title !== undefined) {
    lines.push(why.levelMismatch ? `${title}, at a level you didn't list` : title);
  }
  for (const line of [PAY_WORDS[why.pay], PLACE_WORDS[why.place]]) {
    if (line !== undefined) lines.push(line);
  }
  if (why.mustHave.total > 0) {
    lines.push(
      `Must-haves: ${why.mustHave.matched} of ${why.mustHave.total} backed by your experience`,
    );
  }
  if (why.missing.length > 0) lines.push(`Not shown in your experience: ${why.missing.join(", ")}`);
  if (why.dealbreaker) lines.push("Matches one of your dealbreakers");
  return lines;
}

const REMOTE_WORDS = { remote: "Remote", hybrid: "Hybrid", onsite: "On site" } as const;

// A link the page may render: https only, through the app's one check (safeHref).
export const safeLink = (url: string | null): string | null =>
  url === null ? null : safeHref(url);

// A job's own page (NS-405), from its id: the one address every list links to.
export const jobPage = (id: string): string => `/jobs/${encodeURIComponent(id)}`;

export type JobRow = {
  key: string;
  title: string;
  where: string;
  posted: string;
  fit: string;
  why: string[];
  link: string | null;
  // The job's own page (the job queue, slice 1), or null when the API sent no id.
  page: string | null;
  // The job's id for "Prepare an application", or null where the button shouldn't show (it has
  // an application, or the API didn't say).
  queueId: string | null;
  // A line about the job's application and a link to it in Applications, when it has one.
  application: { words: string; link: string } | null;
  // NS-354: Paul already applied to this company, so Northstar won't prepare this job by itself.
  sameCompany: string | null;
  // NS-409: the same role as a job he already applied to, with a link to that application.
  duplicate: ReturnType<typeof duplicateLine>;
  // NS-374 finding 6: why Northstar won't prepare this strong match by itself.
  notQueued: string | null;
  // NS-477: how this job is sent, when Paul presses Submit himself.
  pressSubmit?: string | null;
  // NS-592: Northstar can't check whether the posting is still open.
  openUnverified?: string | null;
};

// "You already applied to this company" (NS-354): Northstar won't prepare the job by itself, and
// "Prepare an application" still does it when Paul asks.
export const APPLIED_AT_COMPANY =
  "You already applied to this company. Northstar won't prepare this one unless you ask.";
export const sameCompanyLine = (j: {
  appliedAtCompany?: boolean;
  application?: unknown;
  duplicateOf?: unknown;
}): string | null =>
  j.appliedAtCompany === true &&
  (j.application === null || j.application === undefined) &&
  // The duplicate line says more about the same thing (NS-409), so it stands alone.
  (j.duplicateOf === null || j.duplicateOf === undefined)
    ? APPLIED_AT_COMPANY
    : null;

function applicationStage(status: string, source?: string | null) {
  let stage: string;
  switch (status) {
    case "submitted":
    case "confirmed":
    case "in_process":
    case "offer":
    case "ghosted":
      stage = "Already applied";
      break;
    case "needs_human":
      stage = "Needs you";
      break;
    case "submitting":
      stage = "Submission in progress";
      break;
    case "awaiting_approval":
      stage = "Waiting for approval";
      break;
    case "withdrawn":
      stage = "Withdrawn";
      break;
    case "rejected":
      stage = "Rejected";
      break;
    case "queued":
    case "package_ready":
      stage = "Already queued";
      break;
    default:
      stage = "In Applications";
  }
  return source ? `${stage} via ${source}.` : `${stage}.`;
}

function applicationWords(a: z.infer<typeof ExistingApplication>) {
  return a.status ? applicationStage(a.status, a.source) : a.open ? APPLYING : APPLIED_BEFORE;
}

// "Looks like the same role as …" (NS-409): a stored duplicate pairs this job with one Paul already
// applied to. A confirmed match also blocks manual preparation while its twin is active. The
// link opens that application. Names are the API's cleaned text; a missing one reads plainly.
export const SEE_THAT_APPLICATION = "See that application";
export function duplicateLine(j: {
  application?: unknown;
  duplicateOf?: z.infer<typeof DuplicateOf> | null;
}): { words: string; link: string; suggestionId?: string } | null {
  const d = j.duplicateOf;
  if (d === null || d === undefined) return null;
  if (j.application !== null && j.application !== undefined) return null;
  const role = d.title ?? "a job";
  const at = d.company === null ? "" : ` at ${d.company}`;
  if (d.status) {
    const match = d.confirmed ? "Linked role" : "Possible duplicate";
    return {
      words: `${match} · ${role}${at}. ${applicationStage(d.status, d.source)}`,
      link: `/pipeline/${encodeURIComponent(d.applicationId)}`,
      ...(!d.confirmed && d.suggestionId ? { suggestionId: d.suggestionId } : {}),
    };
  }
  return {
    words: `Looks like the same role as ${role}${at}, which you already applied to.`,
    link: `/pipeline/${encodeURIComponent(d.applicationId)}`,
  };
}

// Why the queue leaves out a strong match (NS-374 finding 6), in plain words. "Prepare an
// application" stays, so Paul may still ask; a site Northstar can't fill sends him to the site.
export const CANT_PREPARE =
  "Northstar can't fill in this job's form, so it won't prepare one by itself. If you ask, it will stop and you can apply yourself.";
export const TOO_OLD =
  "This job was posted over a month ago. Northstar won't prepare it unless you ask.";
// NS-423: an Oracle site's sign-in code comes by email, which Northstar reads only once Gmail and
// Calendar are connected, so the queue waits for that.
export const NEEDS_GOOGLE =
  "Northstar will prepare this job once Gmail and Calendar are connected. Connect them in Settings.";
// NS-477: headless sending covers only Greenhouse, Ashby and Lever. On any other site Northstar
// prepares everything, the extension fills the form, and Paul presses Submit. SmartRecruiters
// (NS-488) gets no fill yet, so the API never marks its jobs and this line never shows for them.
export const PRESS_SUBMIT = "You'll press Submit; the extension fills it.";
export const pressSubmitLine = (j: { pressSubmit?: true }): string | null =>
  j.pressSubmit === true ? PRESS_SUBMIT : null;
// NS-592: no checker can read this posting's link, so Northstar can't tell whether it is still open.
// The words never name the job site or how Northstar found the job (NS-484, no-sources.test.ts).
export const OPEN_UNVERIFIED = "Can't confirm it's still open";
export const OPEN_UNVERIFIED_LINE =
  "Northstar can't check whether this posting is still open. Look at it before you apply.";
export const openUnverifiedLine = (j: { openUnverified?: true }): string | null =>
  j.openUnverified === true ? OPEN_UNVERIFIED_LINE : null;
export const notQueuedLine = (j: {
  notQueued?: "cant_prepare" | "too_old" | "needs_google" | null;
  application?: unknown;
}): string | null => {
  if (j.application !== null && j.application !== undefined) return null;
  if (j.notQueued === "cant_prepare") return CANT_PREPARE;
  if (j.notQueued === "too_old") return TOO_OLD;
  if (j.notQueued === "needs_google") return NEEDS_GOOGLE;
  return null;
};

export function jobLocation(j: JobView | AddedJobView): string {
  const mode = j.remote ? REMOTE_WORDS[j.remote] : null;
  return [j.location, mode === j.location ? null : mode].filter(Boolean).join(" · ");
}

// One job in words: what it is, where, how fresh and how well it fits.
export function jobRow(j: JobView, block: ScoreBlock = null, checkingDetails = false): JobRow {
  const place = [j.company, jobLocation(j)].filter(Boolean);
  // A company link can arrive before the full job. It cannot back a score,
  // a description or an application by itself.
  const waiting = j.alert && !j.id;
  return {
    key: String(j.rank),
    title: j.title ?? "Untitled job",
    where: place.length === 0 ? "Company and place unknown" : place.join(" · "),
    posted: postedWords(j),
    fit: !waiting
      ? fitWords(j.fit, block, j.why)
      : checkingDetails
        ? "Checking for the job description…"
        : j.alert?.capturedDraft
          ? "Open the company posting to check the missing details."
          : "A score needs the job description. Open the posting and choose Save this job in the extension.",
    why: waiting ? [] : whyLines(j.why),
    link: safeLink(j.url),
    page: j.id ? jobPage(j.id) : null,
    queueId:
      j.id &&
      (!j.state || j.state === "ready") &&
      j.application === null &&
      !j.duplicateOf?.confirmed
        ? j.id
        : null,
    application: j.application
      ? {
          words: applicationWords(j.application),
          link: `/pipeline/${encodeURIComponent(j.application.id)}`,
        }
      : null,
    sameCompany: sameCompanyLine(j),
    duplicate: duplicateLine(j),
    notQueued: notQueuedLine(j),
    pressSubmit: pressSubmitLine(j),
    openUnverified: openUnverifiedLine(j),
  };
}

// "Prepare an application" (NS-293): the button, the lines for a job that has an application,
// and what the page says after a click. Plain words: nothing is sent until Paul approves.
export const QUEUE_BUTTON = "Prepare an application";
export const APPLYING = "You're applying to this job.";
export const APPLIED_BEFORE = "You applied to this job before.";
export const SEE_IN_PIPELINE = "See it in Applications";

export function queueResultWords(code: unknown): string {
  switch (code) {
    case "added":
      return "Added to your list. Nothing is sent until you approve it.";
    case "already_added":
      return "Already added. Northstar is preparing this application.";
    case "linked_application":
      return "This role already has a linked application. Check Applications for its progress.";
    case "already_applied":
      return "You already applied to this job.";
    case "posting_closed":
      return "This job's posting has closed, so there's nothing to apply to.";
    case "draft":
      return "This job is missing its title or company. Add them first, then try again.";
    case "not_found":
      return "This job isn't saved any more.";
    default:
      return "Couldn't add this job right now. Try again in a minute.";
  }
}

// The heading for a filtered list, and the link from a direction on the Career DNA page.
export const roleHeading = (role: string) => `Jobs for ${role}`;
export const jobsForRole = (role: string) => `/jobs?role=${encodeURIComponent(role)}`;

// What the page says when there is nothing to list (NS-301): what will appear here and the one
// way to start from the app, never a command.
export const NO_JOBS =
  "No strong matches yet. Northstar shows jobs here when they fit your resume and search. Choose companies to watch for more.";
export const WATCH_COMPANIES = "Choose companies to watch";
export const WATCH_COMPANIES_LINK = "/settings/companies";
export const JOB_VIEWS = [
  ["recent", "For you"],
  ["fresh", "Not applied"],
  ["suggested", "Worth a look"],
  ["older", "Older"],
] as const;
type MatchView = (typeof JOB_VIEWS)[number][0];

// Guard against an older API that ignores the view and returns all fit bands.
export function matchesView(job: JobView, view: MatchView) {
  if ((job.alert || job.state) && view === "recent") return true;
  if (job.alert && view === "older") return job.ageHours > RECENT_HOURS;
  if (view === "fresh") return freshMatch(job);
  if (view === "suggested")
    return job.ageHours <= RECENT_HOURS && job.fit?.band === "suggest" && job.fit.reason === "ok";
  if (job.fit?.band !== "queue") return false;
  return view === "older" ? job.ageHours > RECENT_HOURS : job.ageHours <= RECENT_HOURS;
}

export const JOBS_INTRO: Record<MatchView, string> = {
  recent: "Strong matches from employer boards in the last 30 days.",
  fresh: "Jobs from the last 30 days you haven’t applied to yet.",
  suggested:
    "Jobs from the last 30 days that match some of your experience but scored below a strong match.",
  older: "Jobs over 30 days old. Northstar won’t queue them on its own.",
};

export const JOB_SORT = {
  "": "Recommended",
  fit: "Highest fit",
  newest: "Newest first",
  company: "Company A–Z",
};
export const JOB_FILTERS = {
  source: {
    "": "All sources",
    saved: "Saved by you",
    alerts: "Job alert emails",
    direct: "Employer boards only",
  },
  work: { "": "All work types", remote: "Remote", hybrid: "Hybrid", onsite: "On-site" },
  score: { "": "Any score", "70": "70+", "80": "80+", "90": "90+", unscored: "Unscored" },
  age: { "": "Any time", "1": "Last 24 hours", "7": "Last 7 days", "14": "Last 14 days" },
};
type Filters = Record<keyof typeof JOB_FILTERS | "q", string>;
const option = (value: unknown, options: Record<string, string>) =>
  typeof value === "string" && Object.hasOwn(options, value) ? value : "";

export function canShowUnscored(view: MatchView, source: string) {
  return view !== "suggested" && source !== "direct";
}

function readFilters(params: Record<string, unknown>, view: MatchView): Filters {
  // An old address carries the alert sender's internal code; links built from it say "alerts"
  // instead, so the address bar never names where the jobs came from (NS-486).
  const asked = params.source === "linkedin" ? "alerts" : params.source;
  const source = params.direct === "true" ? "direct" : option(asked, JOB_FILTERS.source);
  const score = option(params.score, JOB_FILTERS.score);
  return {
    q: typeof params.q === "string" ? params.q.trim().slice(0, 100) : "",
    source,
    work: option(params.work, JOB_FILTERS.work),
    score: score === "unscored" && !canShowUnscored(view, source) ? "" : score,
    age: view === "older" ? "" : option(params.age, JOB_FILTERS.age),
  };
}

// Keep navigation and live refreshes on the same filters. Changing a sort,
// tab or filter starts at page one. Preserve old direct and fresh bookmarks.
export function jobSearch(params: Record<string, string | string[] | undefined>) {
  const view: MatchView =
    params.fresh === "true" || params.view === "fresh"
      ? "fresh"
      : params.view === "suggested" || params.view === "older"
        ? params.view
        : "recent";
  const role = typeof params.role === "string" && params.role ? params.role : null;
  const page =
    typeof params.page === "string" && /^[1-9]\d{0,7}$/.test(params.page) ? Number(params.page) : 1;
  const sort = option(params.sort, JOB_SORT);
  const filters = readFilters(params, view);
  function queryFor(order: string, active: Filters, query = new URLSearchParams()) {
    if (role) query.set("role", role);
    if (active.source === "direct") query.set("direct", "true");
    else if (active.source) query.set("source", active.source);
    for (const key of ["q", "work", "score", "age"] as const) {
      if (active[key]) query.set(key, active[key]);
    }
    if (order) query.set("sort", order);
    return query;
  }
  function href(
    next: {
      view?: MatchView;
      direct?: boolean;
      page?: number;
      sort?: string;
      filters?: Partial<Filters>;
    } = {},
  ) {
    const selected = next.view ?? view;
    const active = readFilters(next.filters ?? filters, selected);
    if (next.direct !== undefined) active.source = next.direct ? "direct" : "";
    const query = queryFor(option(next.sort ?? sort, JOB_SORT), active);
    if (selected === "fresh") query.set("fresh", "true");
    else if (selected !== "recent") query.set("view", selected);
    if (next.page && next.page > 1) query.set("page", String(next.page));
    return query.size ? `/jobs?${query}` : "/jobs";
  }
  const query = queryFor(sort, filters, new URLSearchParams({ view, page: String(page) }));
  // Resolve a newly saved job to its actual page. Never carry its focus
  // over to the next filter, sort or page selection.
  if (
    view === "recent" &&
    typeof params.focus === "string" &&
    /^[a-zA-Z0-9-]{1,100}$/.test(params.focus)
  )
    query.set("focus", params.focus);
  return {
    view,
    role,
    direct: filters.source === "direct",
    sort,
    filters,
    href,
    path: `/jobs?${query}`,
  };
}
export type JobSearch = ReturnType<typeof jobSearch>;
export const NO_ROLE_JOBS = "No strong matches in this role right now.";
// The page's one line when no job can get a score until Paul adds something (NS-312): the
// sentence itself is the link, so its words aren't said twice.
export type ScoreHelp = { href: string; text: string };
const SCORE_HELP: Record<"resume" | "preferences", ScoreHelp> = {
  resume: { href: "/settings/resume", text: "Add your resume to see how well each job fits you." },
  preferences: {
    href: "/settings/jobs",
    text: "Say what jobs you want to see how well each job fits you.",
  },
};
export const scoreHelp = (jobs: readonly JobView[], block: ScoreBlock): ScoreHelp | null =>
  block !== null && jobs.some((j) => j.fit === null && (!j.alert || j.id))
    ? SCORE_HELP[block]
    : null;

// The page's anchor for one job, from its id's safe characters only: "See it in Jobs" links here.
export const jobFocus = (id: string): string => id.replace(/[^A-Za-z0-9-]/g, "");
export const jobAnchor = (id: string): string => `job-${jobFocus(id)}`;

// Where a job Paul added stands, in words.
export function addedStateWords(a: AddedJobView): string {
  if (a.state === "draft") {
    const missing = [!a.title && "job title", !a.company && "company"].filter(Boolean);
    return missing.length
      ? `Missing ${missing.join(" and ")}. Open the posting and fill in these details.`
      : "Check the posting details below before continuing.";
  }
  if (a.state === "closed") return "The job posting has closed";
  if (a.fit === null) return "Not scored yet";
  return `Fit ${a.fit.score} out of 100 · ${BAND_WORDS[a.fit.band]}`;
}

export type AddedRow = JobRow & {
  anchor: string;
  state: string;
  page: string;
  // A draft: Paul fills in its title and company here (NS-338 slice 3), starting from what it has.
  fill: { jobId: string; title: string; company: string } | null;
};

// One job Paul added in words: its name, company, where it stands and what he can do next.
export function addedRow(a: AddedJobView, block: ScoreBlock = null): AddedRow {
  const fit = a.fit ? { reason: null, stretch: false, ...a.fit } : null;
  return {
    key: a.id,
    anchor: jobAnchor(a.id),
    title: a.title ?? "Job without a title",
    where: a.company ?? "Company unknown",
    state: addedStateWords(a),
    posted:
      a.ageHours === undefined
        ? ""
        : postedWords({ ageHours: a.ageHours, firstSeenOnly: a.firstSeenOnly }),
    fit: fitWords(fit, block, a.why),
    why: a.state === "ready" && a.fit ? whyLines(a.why) : [],
    link: safeLink(a.url),
    page: jobPage(a.id),
    // Only a ready job can be prepared; a draft or closed posting can't get an application.
    queueId:
      a.state === "ready" && a.application === null && !a.duplicateOf?.confirmed ? a.id : null,
    application: a.application
      ? {
          words: applicationWords(a.application),
          link: `/pipeline/${encodeURIComponent(a.application.id)}`,
        }
      : null,
    sameCompany: a.state === "ready" ? sameCompanyLine(a) : null,
    duplicate: a.state === "ready" ? duplicateLine(a) : null,
    notQueued: a.state === "ready" ? notQueuedLine(a) : null,
    openUnverified: a.state === "ready" ? openUnverifiedLine(a) : null,
    fill:
      a.state === "draft" ? { jobId: a.id, title: a.title ?? "", company: a.company ?? "" } : null,
  };
}

// "Fill it in" on a draft (NS-338 slice 3): its title and company, then Northstar scores it.
export const FILL_HEADING = "Add its title and company";
export const FILL_TITLE = "Job title";
export const FILL_COMPANY = "Company";
export const FILL_BUTTON = "Save";
// The API's own limit for each (POSTING_TEXT_MAX).
export const FILL_MAX = 200;

// What's wrong with Paul's two values before anything is sent, or null.
export function fillProblem(title: string, company: string): string | null {
  if (title.trim() === "" || company.trim() === "")
    return "Add both the job title and the company.";
  if (title.trim().length > FILL_MAX || company.trim().length > FILL_MAX) {
    return "Use 200 characters or fewer for each.";
  }
  return null;
}

// The API's answer to a fill, in words.
export function fillResultWords(status: number | null, code: unknown): string {
  if (status === 200 && code === "ready") return "Saved. Northstar is scoring this job now.";
  if (status === 200) return "Saved, but Northstar still needs its title and company.";
  if (status === 400) return "Northstar couldn't use that. Check the title and company.";
  if (status === 404) return "This job isn't saved any more.";
  if (code === "not_draft") return "This job already has its title and company.";
  return "Northstar couldn't save that just now. Nothing is lost. Try again.";
}
