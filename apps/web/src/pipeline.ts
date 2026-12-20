import { z } from "zod";
import { waitedFor } from "./approvals";
import {
  AutoSubmitBlocker,
  type AutoSubmitBlockerView,
  blockerSummary,
  isTemporaryHold,
  undoDeadline,
} from "./auto-submit-blockers";
import { siteName } from "./plain-words";
import { cardStep, Progress } from "./progress";

// The pipeline page (NS-168, DSH-001, DSH-006): the API's answers and the plain decisions made
// from them.

// The application state machine's statuses, in pipeline order: a copy of APPLICATION_STATUSES in
// packages/domain/src/application-status.ts (the web app doesn't depend on the domain package).
// A new status needs a word below in the same PR, or the board refuses to parse.
export const APPLICATION_STATUSES = [
  "discovered",
  "scored",
  "queued",
  "package_ready",
  "awaiting_approval",
  "submitting",
  "needs_human",
  "submitted",
  "confirmed",
  "in_process",
  "offer",
  "rejected",
  "withdrawn",
  "ghosted",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

// One status vocabulary everywhere (UX-020, tokens.md): found, getting ready, waiting for your OK,
// sending now, submitted, needs your hands, interviewing, offer, closed. "Queued", "Awaiting you"
// and "Submitting" read as system words; Paul chose these on 2026-12-03 (NS-328 slice 4f). Every
// ending but an offer is a neutral "closed", never "rejected" (tokens.md; no loss copy, UX-045).
// Written in sentence case, as everyday labels are (NS-312), never lowercase like a code.
export const STATUS_WORDS: Record<ApplicationStatus, string> = {
  discovered: "Found",
  scored: "Found",
  queued: "Getting ready",
  package_ready: "Getting ready",
  awaiting_approval: "Waiting for your OK",
  submitting: "Sending now",
  needs_human: "Finish it yourself",
  submitted: "Submitted",
  confirmed: "Confirmed",
  in_process: "Interviewing",
  offer: "Offer",
  rejected: "Closed",
  withdrawn: "Closed",
  ghosted: "Closed",
};

// What happens next for an application, in one plain sentence under its title (NS-312), so its
// page never shows a bare status word. One Paul turned down still reads "Waiting for your OK", but its
// next step is "Prepare it again", not the Queue.
// `byHand`: the job is on a site Paul applies to himself (NS-393), so Northstar never prepares or
// sends it there; the page offers its own link, resume and "I applied" below (#794).
export function nextStep(
  status: ApplicationStatus,
  canPrepareAgain: boolean | undefined,
  byHand = false,
  blocker?: AutoSubmitBlockerView,
  skipReason?: "captcha",
): string {
  if (byHand && (status === "queued" || status === "package_ready")) {
    return "You apply on this job site yourself. Your resume and saved answers are below.";
  }
  // One case per status and no default, so a new status can't silently borrow another's sentence.
  switch (status) {
    case "discovered":
    case "scored":
      return "Northstar found this job and hasn't started preparing the application yet.";
    case "queued":
    case "package_ready":
      // True whether the preparing step is running, off, or stopped to ask Paul for something.
      return "Northstar prepares the application next. If it needs something from you, it says so below.";
    case "awaiting_approval":
      if (canPrepareAgain === true) {
        return "You turned this application down. Choose Prepare it again if you'd like a new one.";
      }
      if (blocker?.stage === "approved_waiting") {
        return blockerSummary(blocker);
      }
      return "It waits for your OK in Review. Once it's approved, Northstar sends it.";
    case "submitting":
      return "Northstar is sending the application now.";
    case "needs_human":
      return "Northstar needs you to finish this one yourself.";
    case "submitted":
      return "Sent. Replies about it show up in your Inbox.";
    case "confirmed":
      return "The employer confirmed receipt. Check your Inbox for updates.";
    case "in_process":
      return "You're interviewing for this job.";
    case "offer":
      return "You have an offer for this job.";
    case "withdrawn":
      if (skipReason === "captcha") {
        return "Skipped because the job site asked for a CAPTCHA. Northstar never tries to pass these.";
      }
      return "This application is closed. There's nothing more to do.";
    case "rejected":
    case "ghosted":
      return "This application is closed. There's nothing more to do.";
  }
}

const SubmissionStop = z.object({
  relatedThreadId: z
    .string()
    .regex(/^[0-9a-f]{1,32}$/)
    .optional()
    .catch(undefined),
  reason: z.string(),
  pressed: z.boolean(),
  steps: z.array(z.object({ step: z.string(), outcome: z.string() })).optional(),
  // What the job site answered (NS-562): a code read as text and worded by `siteAnswerLines`; an
  // odd value is dropped, never shown.
  siteAnswer: z.string().max(64).optional().catch(undefined),
});
export type SubmissionStopView = z.infer<typeof SubmissionStop>;

const OpenFailure = z.object({
  deadLetterId: z.string(),
  kind: z.string(),
  reasonCode: z.string(),
  attempts: z.number(),
  deadAt: z.string(),
});
export type OpenFailureView = z.infer<typeof OpenFailure>;

const Application = z.object({
  submittedAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
  pickedUpAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
  pendingSince: z.iso.datetime({ offset: true }).optional().catch(undefined),
  readySince: z.iso.datetime({ offset: true }).optional().catch(undefined),
  // A best-effort check time from the worker. Older servers may omit it.
  pickup: z
    .object({ at: z.string().datetime({ offset: true }), kind: z.enum(["estimated", "scheduled"]) })
    .optional()
    .catch(undefined),
  applicationId: z.string(),
  // The job it is for, so it links to the job's own page (the job queue, slice 1). Absent from an
  // API served before it.
  jobId: z.string().optional(),
  status: z.enum(APPLICATION_STATUSES),
  jobTitle: z.string().nullable(),
  company: z.string().nullable(),
  ats: z.string().nullable(),
  // The job's latest fit (NS-207); null while it is unscored.
  fitScore: z.number().nullable(),
  fitBand: z.enum(["queue", "suggest", "skip"]).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  // Where it is right now (NS-318 slice 2b); null when the API couldn't read it, absent from an
  // API served before it.
  progress: Progress.nullable().optional(),
  // Paul starred it to keep it in his queue (NS-405 slice 2). Absent from an older API.
  kept: z.boolean().optional(),
  // Submission stop codes when status is needs_human (optional for older servers).
  stop: SubmissionStop.optional(),
  // Newest open failure for this application when any exists (optional for older servers).
  openFailure: OpenFailure.optional(),
  // Why an application at awaiting_approval didn't auto-submit or is held from sending.
  blocker: AutoSubmitBlocker.optional(),
  // Why a withdrawn application was automatically skipped (e.g. CAPTCHA).
  skipReason: z.enum(["captcha"]).optional(),
});
export type ApplicationView = z.infer<typeof Application>;

// A declined package can still have awaiting_approval status. Only a live request
// needs an OK. Older servers give us the status transition time but not the filing time.
export function approvalPendingSince(app: ApplicationView): string | null {
  if (app.status !== "awaiting_approval" || app.blocker?.stage !== "needs_approval") return null;
  const at = app.pendingSince ?? app.updatedAt;
  return Number.isFinite(Date.parse(at)) ? at : null;
}

// An overall estimate can include both phases. Only time an actual step
// with its own recorded start, never a pickup, hold or stopped application.
export function preparationStart(app: ApplicationView): number | null {
  const progress = app.progress;
  if (
    app.pickup ||
    app.openFailure ||
    app.blocker ||
    (app.status !== "queued" && app.status !== "package_ready") ||
    (progress?.step !== "tailoring" && progress?.step !== "filling") ||
    !progress.stepStartedAt
  )
    return null;
  const start = Date.parse(progress.stepStartedAt);
  return Number.isFinite(start) ? start : null;
}

// Keep watching between the end of undo and a confirmed pickup, even if the next
// queue check is unknown. A form, failure or setting that needs attention stops polling.
export function watchPickup(app: ApplicationView): boolean {
  if (app.openFailure) return false;
  return (
    !!app.pickup ||
    (app.status === "awaiting_approval" &&
      isTemporaryHold(app.blocker) &&
      !undoDeadline(app.blocker))
  );
}
export const ApplicationsBody = z.object({ items: z.array(Application) });

const Item = z.object({
  occurredAt: z.string(),
  type: z.string(),
  actor: z.string(),
  line: z.string(),
});
export type TimelineView = z.infer<typeof Item>;
// A stopped application may have no open handoff card (an older run or a failed card read).
// Its timeline still has the gateway's reason. Show the newest stop beside the status, not only
// at the bottom of a long history.
export function latestStopLine(items: readonly TimelineView[]): string | null {
  return items.findLast((item) => item.type === "apply_submission.needs_human")?.line ?? null;
}
// The Apply Gateway's own lines that say again what the status moves say ("Sending an application
// through the company's job site" beside "Sending the application"): an application's timeline
// shows the move only (the 2026-12-10 click-through). Every claim is followed by its move.
const REPEATS_A_MOVE = new Set(["apply_submission.claimed", "apply_submission.submitted"]);

export function timelineItems<T extends { type: string }>(items: readonly T[]): T[] {
  return items.filter((i) => !REPEATS_A_MOVE.has(i.type));
}

// NS-488: whether the application page offers the extension's fill on a page Paul applies on
// himself: never where the API says the extension may not fill it (SmartRecruiters).
export const offersFill = (body: { noFill?: true }): boolean => body.noFill !== true;

export const TimelineBody = z.object({
  application: Application,
  items: z.array(Item),
  postingUrl: z.string().nullable().optional(),
  // NS-393: the posting on a site Paul applies to himself; the job's own link may be a feed's.
  byHandUrl: z.string().nullable().optional(),
  // NS-477: the page is a Copilot one: the extension fills it and Paul presses Submit.
  copilot: z.boolean().optional(),
  // NS-488: Paul applies on this page himself and the extension may not fill it, so the page offers
  // no fill. Optional: an older API sends none, and its fill button refuses such a page anyway.
  noFill: z.literal(true).optional(),
  // Paul turned its package down and can send it back to be prepared (NS-293). Optional so a
  // page served before the API's NS-293 still reads (no button then).
  canPrepareAgain: z.boolean().optional(),
  // Paul removed it from his queue and may put it back (NS-417). Optional: an older API sends none.
  canPutBack: z.boolean().optional(),
  // Open failures for this application, newest first (optional for older servers).
  openFailures: z.array(OpenFailure).optional(),
});

// A failed start alone does not mean the worker is down. Older servers return
// just the boolean, so only offer a specific fix when the API can name one.
const PrepareNowReply = z.object({
  startedNow: z.boolean(),
  reason: z.enum(["not_started", "not_running"]).optional(),
});

export function prepareNowResult(status: number, body: unknown) {
  if (status === 401) return "signed_out";
  const reply = status === 200 ? PrepareNowReply.safeParse(body) : null;
  if (!reply?.success) return "unknown";
  return reply.data.startedNow ? "started" : (reply.data.reason ?? "unknown");
}

// "Prepare it again" (NS-293): the button, the line above it, and what the page says after a
// click. Plain words: a new version comes to the Queue, and nothing is sent until Paul approves.
export const PREPARE_AGAIN_BUTTON = "Prepare it again";
export const PREPARE_AGAIN_HINT =
  "You turned this application down. Want another try? First change anything you like, such as your answers or resume. Then ask Northstar to make a new one for you to approve.";

export function prepareAgainWords(code: unknown): string {
  switch (code) {
    case "queued":
      return "Done. Northstar will prepare a new version and send it to you for your OK. Nothing is sent until you approve it.";
    case "not_turned_down":
      return "This application isn't turned down any more, so there's nothing to redo.";
    case "not_found":
      return "This application doesn't exist any more.";
    default:
      return "Couldn't do that right now. Try again in a minute.";
  }
}

export type Column = { word: string; items: ApplicationView[] };

// The board: one column per status word that has applications, in the state machine's order.
// Within a column, the API's order (newest change first) is kept.
export function boardColumns(apps: ApplicationView[]): Column[] {
  const words = [...new Set(APPLICATION_STATUSES.map((s) => STATUS_WORDS[s]))];
  return words
    .map((word) => ({ word, items: apps.filter((a) => STATUS_WORDS[a.status] === word) }))
    .filter((c) => c.items.length > 0);
}

// A card's title. A draft job may have no title or company yet (NS-114).
export function cardTitle(a: ApplicationView): string {
  return `${a.jobTitle ?? "Untitled job"} at ${a.company ?? "Unknown company"}`;
}

// "changed 3 hours ago", or "changed just now".
export function changedAgo(updatedAt: string, nowMs: number): string {
  const waited = waitedFor(updatedAt, nowMs);
  return waited === "just now" ? "changed just now" : `changed ${waited} ago`;
}

// The page's one main action (NS-301): what someone is most likely to do next. Anything waiting
// for Paul's OK comes first; otherwise, finding jobs to apply to. The count is the Queue's own
// (`GET /approvals`, as Today counts it), never the pipeline's: a filter would hide some, and a
// turned-down application still reads "Waiting for your OK" but isn't in the Queue. Unreadable is null.
export type PageAction = { href: string; label: string };
export function pipelineAction(waiting: number | null): PageAction {
  if (waiting === null || waiting === 0) return { href: "/jobs", label: "Find jobs to apply to" };
  return {
    href: "/approvals",
    label: waiting === 1 ? "Review 1 waiting for your OK" : `Review ${waiting} waiting for your OK`,
  };
}

// An application's page has a main action only while it waits in the Queue (NS-301). One Paul
// turned down still reads "Waiting for your OK" but isn't in the Queue: its next step is "Prepare it
// again", so it gets no main action here.
export function detailAction(
  status: ApplicationStatus,
  canPrepareAgain: boolean | undefined,
  blocker?: AutoSubmitBlockerView,
): PageAction | null {
  return status === "awaiting_approval" &&
    canPrepareAgain !== true &&
    blocker?.stage !== "approved_waiting"
    ? { href: "/approvals", label: "Open for review" }
    : null;
}

// What the pipeline shows (NS-301): a first visit's empty state, "nothing matches" when filters
// hide everything (the filters stay open, so they can be changed), or the applications.
export type PipelineView = "empty" | "no_match" | "list";
export const pipelineView = (count: number, filtered: boolean): PipelineView =>
  count > 0 ? "list" : filtered ? "no_match" : "empty";

// What an empty pipeline says (NS-301): what will appear here, and how to start.
export const PIPELINE_EMPTY =
  "Every application Northstar prepares for you shows up here, from the first draft to an offer. To start one, pick a job you like.";

// The pipeline's filters and view (NS-207, DSH-001), kept in the URL so a view can be bookmarked.
// The API applies them; the page only reads and writes the query string.
export const FIT_BANDS = ["queue", "suggest", "skip"] as const;
export type FitBand = (typeof FIT_BANDS)[number];
export const BAND_WORDS: Record<FitBand, string> = {
  queue: "Strong match",
  suggest: "Worth a look",
  skip: "Weak match",
};
// The ATS names the sources know (a copy of ATS_KINDS in packages/db/src/schema.ts: add a new
// ATS here in the same PR), plus "other" for a job with none.
export const SOURCES = [
  "greenhouse",
  "lever",
  "ashby",
  "workday",
  "smartrecruiters",
  "workable",
  "other",
] as const;

// A source as a person names it in the filter (NS-292 slice 5): the site's own name, or
// "somewhere else" for a job with none.
export const sourceWords = (source: string): string =>
  source === "other" ? "somewhere else" : siteName(source);

export type Filters = {
  company?: string;
  band?: FitBand;
  source?: string;
  from?: string;
  to?: string;
};
export type PipelineQuery = { filters: Filters; view: "board" | "table" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// A real calendar day: 2026-13-01 and 2026-02-30 aren't (the API refuses them too).
function realDay(d: string): boolean {
  if (!DAY.test(d)) return false;
  const ms = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(d);
}
const one = (v: string | string[] | undefined): string | undefined =>
  typeof v === "string" ? v.trim() : undefined;

// Reads the page's search params, keeping only well-formed fields (the API checks them again).
// An empty field means no filter.
export function parseFilters(params: Record<string, string | string[] | undefined>): PipelineQuery {
  const filters: Filters = {};
  const company = one(params.company);
  if (company && company.length <= 100 && !/\p{Cc}/u.test(company)) filters.company = company;
  const band = one(params.band);
  if (band && (FIT_BANDS as readonly string[]).includes(band)) filters.band = band as FitBand;
  const source = one(params.source);
  if (source && (SOURCES as readonly string[]).includes(source)) filters.source = source;
  const from = one(params.from);
  if (from && realDay(from)) filters.from = from;
  const to = one(params.to);
  if (to && realDay(to)) filters.to = to;
  // A reversed range would be refused by the API: drop both ends rather than show an error.
  if (filters.from && filters.to && filters.from > filters.to) {
    delete filters.from;
    delete filters.to;
  }
  return { filters, view: one(params.view) === "table" ? "table" : "board" };
}

// The query string for these filters (and a view), "" when there are none. Fields in a fixed
// order, so the same view always has the same URL.
export function filterQuery(filters: Filters, view?: "board" | "table"): string {
  const params = new URLSearchParams();
  for (const key of ["company", "band", "source", "from", "to"] as const) {
    const value = filters[key];
    if (value !== undefined) params.set(key, value);
  }
  if (view === "table") params.set("view", "table");
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

export type TableRow = {
  application: ApplicationView;
  applicationId: string;
  title: string;
  company: string;
  status: string;
  // Where it is right now (NS-318 slice 2b), or null when the API couldn't say.
  now: string | null;
  fit: string;
  changed: string;
};

// The table view's rows, in the API's order (newest change first). Status in words (UX-020).
export function tableRows(apps: ApplicationView[], nowMs: number): TableRow[] {
  return apps.map((a) => ({
    application: a,
    applicationId: a.applicationId,
    title: a.jobTitle ?? "Untitled job",
    company: a.company ?? "Unknown company",
    status:
      a.status === "withdrawn" && a.skipReason === "captcha"
        ? "Skipped (CAPTCHA)"
        : STATUS_WORDS[a.status],
    // Only a step that says more than the status word (cardStep).
    now:
      a.status === "withdrawn" && a.skipReason === "captcha"
        ? "The job site asked for a CAPTCHA."
        : cardStep(a.progress),
    fit:
      a.fitScore === null || a.fitBand === null
        ? "No match score"
        : `${a.fitScore} · ${BAND_WORDS[a.fitBand]}`,
    changed: changedAgo(a.updatedAt, nowMs),
  }));
}
