import { describeHeldBack, HeldBack } from "@northstar/llm";
import { detectAts, type IngestResult, termsFor } from "@northstar/sources";
import type { Span } from "@opentelemetry/api";
import { z } from "zod";
import { MAX_PAGE_TEXT } from "./capture.js";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// POST /jobs/add (NS-323, SRC-001): Paul pastes a job's link into the app. Session only.
// - A sign-in site's link (LinkedIn, Indeed, Glassdoor: `termsFor` says prohibited) is never read;
//   Paul pastes the description and it is saved from that text only (ADR-0003).
// - A known job site's link is read through that site's own public API, as `jobs add <url>` and
//   the extension's capture do.
// - Any other link is never fetched by the server: its owner controls its DNS (the capture
//   endpoint's rule), so Paul pastes the description and it is saved from that text only.
// The text is untrusted data: it only ever reaches the job-extract route and its provenance check.

export type AddJobPorts = {
  byUrl: (url: string) => Promise<IngestResult>;
  byText: (url: string, text: string) => Promise<IngestResult>;
  // One Fit Score pass over every job not yet scored, as after `jobs add`.
  score: () => Promise<unknown>;
  // The saved job's title, company and newest fit, whether it already has its one application,
  // and whether it can still get one (ready and its posting not known closed); null when unknown.
  job: (jobId: string) => Promise<{
    title: string | null;
    company: string | null;
    fit: { score: number; band: "queue" | "suggest" | "skip" } | null;
    applied: boolean;
    open: boolean;
    // Saved as a draft: Northstar couldn't read its title or company (NS-338).
    draft: boolean;
  } | null>;
  // recordJobAddedByUser (NS-338): remembers that Paul added this job, so Jobs always shows it.
  recordAdded?: (jobId: string) => Promise<unknown>;
  // Whether the job pipeline is on now (Paul's setting, else WORKER_JOB_PIPELINE; NS-319).
  pipelineOn: () => Promise<boolean>;
};

const Add = z.object({
  url: z.string().trim().min(1).max(2048),
  // Trimmed first, so a box of whitespace counts as no text.
  text: z.string().trim().max(MAX_PAGE_TEXT).optional(),
});

const Band = z.enum(["queue", "suggest", "skip"]);
const Added = z.object({
  status: z.enum(["saved", "already_saved", "needs_text", "not_a_job", "bad_link", "failed"]),
  // Only with needs_text, why the description is wanted: a site that needs a sign-in, a site
  // Northstar doesn't open, or a job site that couldn't be read just now.
  askWhy: z.enum(["sign_in", "not_opened", "unreadable"]).nullable(),
  jobId: z.string().nullable(),
  title: z.string().nullable(),
  company: z.string().nullable(),
  fit: z.object({ score: z.number(), band: Band }).nullable(),
  // It already has its one application.
  applied: z.boolean(),
  // A strong match that can still get an application, and the job pipeline is on: Northstar will
  // queue it on a coming pass, within the daily limit.
  prepares: z.boolean(),
  // A strong match that can still get an application while the pipeline is off: Paul may queue it.
  canPrepare: z.boolean(),
  // Saved as a draft (no title or company read): it shows under "Added by you" in Jobs (NS-338).
  draft: z.boolean(),
});
type Added = z.infer<typeof Added>;

const EMPTY: Omit<Added, "status"> = {
  askWhy: null,
  jobId: null,
  title: null,
  company: null,
  fit: null,
  applied: false,
  prepares: false,
  canPrepare: false,
  draft: false,
};

// What reading a job site's link can end in that Paul's pasted text may still save.
const TRY_TEXT = new Set<IngestResult["status"]>(["refused", "failed", "not_a_job"]);

function isWebLink(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function addJobEndpoint(ports: AddJobPorts): AnyEndpoint {
  return endpoint({
    method: "POST",
    path: "/jobs/add",
    auth: "session",
    // The text above, the link and the JSON around them.
    maxBodyBytes: 96 * 1024,
    input: Add,
    output: Added,
    handler: async ({ url, text }, { span }) => {
      const body = await handle(ports, url, text, span);
      if ("held" in body) return { ok: false, status: 503, error: "paused" };
      span.setAttribute("add_job.status", body.status);
      return { ok: true, body };
    },
  });
}

async function handle(
  ports: AddJobPorts,
  url: string,
  text: string | undefined,
  span: Span,
): Promise<Added | { held: true }> {
  const pasted = text === undefined || text === "" ? null : text;
  if (!isWebLink(url)) return { ...EMPTY, status: "bad_link" };
  const signIn = termsFor(url).terms === "prohibited";
  try {
    let result: IngestResult | null = null;
    let askWhy: Added["askWhy"] = signIn ? "sign_in" : "not_opened";
    if (!signIn && detectAts(url) !== null) {
      span.setAttribute("add_job.via", "link");
      const byLink = await ports.byUrl(url);
      if (!TRY_TEXT.has(byLink.status)) result = byLink;
      // The job site's own read didn't work: the description is the way in now.
      else askWhy = "unreadable";
    }
    if (result === null) {
      // Nothing else is ever fetched: without Paul's text there is nothing to read.
      if (pasted === null) return { ...EMPTY, status: "needs_text", askWhy };
      span.setAttribute("add_job.via", "text");
      result = await ports.byText(url, pasted);
    }
    return await answer(ports, result, span);
  } catch (error) {
    // A kill switch, breaker or the spend cap held the model back (NS-206): retry later.
    if (!(error instanceof HeldBack)) throw error;
    span.setAttribute("add_job.held_by", describeHeldBack(error));
    return { held: true };
  }
}

async function answer(ports: AddJobPorts, r: IngestResult, span: Span): Promise<Added> {
  switch (r.status) {
    case "refused":
    case "failed":
      // That it happened goes on the span; its reason never does (it can quote the address).
      span.setAttribute(`add_job.${r.status}`, true);
      return { ...EMPTY, status: "failed" };
    case "not_a_job":
      return { ...EMPTY, status: "not_a_job" };
    default:
      break;
  }
  try {
    await ports.score();
  } catch (error) {
    // The job is saved either way; the next pass scores it. Its class only, never its message.
    span.setAttribute("add_job.score_error", error instanceof Error ? error.name : "Error");
  }
  const status = r.status === "unchanged" ? "already_saved" : "saved";
  try {
    // Jobs lists every job Paul added (NS-338). The save stands even when this can't be stored.
    const recorded = await ports.recordAdded?.(r.jobId);
    // Anything but a new or existing record (the job isn't the candidate's) leaves a trace.
    if (recorded !== undefined && recorded !== "recorded" && recorded !== "exists") {
      span.setAttribute("add_job.record_result", String(recorded));
    }
  } catch (error) {
    span.setAttribute("add_job.record_error", error instanceof Error ? error.name : "Error");
  }
  let job: Awaited<ReturnType<AddJobPorts["job"]>> = null;
  let pipelineOn = false;
  try {
    [job, pipelineOn] = await Promise.all([ports.job(r.jobId), ports.pipelineOn()]);
  } catch (error) {
    // The save stands; the page says the score comes later and promises nothing.
    span.setAttribute("add_job.read_error", error instanceof Error ? error.name : "Error");
  }
  const fit = job?.fit ?? null;
  // Only a strong match that can still get its one application is promised or offered one.
  const strong = fit?.band === "queue" && job !== null && job.open && !job.applied;
  return {
    ...EMPTY,
    status,
    jobId: r.jobId,
    // Posting text is untrusted: cleaned of control and hidden characters, cut short.
    title: job?.title ? postingText(job.title) : null,
    company: job?.company ? postingText(job.company) : null,
    fit,
    applied: job?.applied ?? false,
    prepares: strong && pipelineOn,
    canPrepare: strong && !pipelineOn,
    draft: job?.draft ?? false,
  };
}
